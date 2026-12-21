import { sanitizeTranslationHtml, translationAttributes } from './chapterHtml';
import * as cheerio from 'cheerio';
import type {
  ProviderId,
  TranslationRequestOptions,
} from '@services/translate/types';
import { GtxProvider } from '@services/translate/providers/gtxProvider';
import { GoogleProvider } from '@services/translate/providers/googleProvider';
import { DeepLProvider } from '@services/translate/providers/deeplProvider';
import { MicrosoftProvider } from '@services/translate/providers/microsoftProvider';

export interface TranslateProviderConfig extends TranslationRequestOptions {
  providerId: ProviderId;
  localBook?: boolean;
  apiKey?: string;
  extra?: Record<string, string>;
}

const PROVIDERS = {
  gtx: GtxProvider,
  google: GoogleProvider,
  deepl: DeepLProvider,
  microsoft: MicrosoftProvider,
};

const boundaries = new Set(
  'p div section article aside main header footer nav h1 h2 h3 h4 h5 h6 blockquote pre li ol ul dl dt dd figure figcaption table thead tbody tfoot tr th td caption details summary address center hr br img audio video svg math'.split(
    ' ',
  ),
);
const media = new Set(['hr', 'br', 'img', 'audio', 'video', 'svg', 'math']);
const standalone = /^(p|h[1-6]|div)$/;

function collectParagraphs($: cheerio.CheerioAPI) {
  const items: {
    source: cheerio.Cheerio<cheerio.AnyNode>;
    tag: string;
    text: string;
  }[] = [];
  // Only split inline wrappers if they contain an actual boundary. A name in
  // italics, for example, needs the same sentence context as the rest.
  const split = new Set<cheerio.AnyNode>();
  for (const node of $('body *').toArray()) {
    if (!boundaries.has(node.name)) continue;
    for (
      let current: cheerio.AnyNode | null = node;
      current && !split.has(current);
      current = current.parent
    ) {
      split.add(current);
    }
  }

  function visit(parent: cheerio.Element) {
    const container = $(parent);
    let run: cheerio.AnyNode[] = [];
    const flush = () => {
      if (!run.length) return;
      const nodes = $(run);
      run = [];
      const text = nodes.text().trim();
      if (!text) return;
      if (
        standalone.test(parent.name) &&
        nodes.length === parent.children.length
      ) {
        items.push({ source: container, tag: parent.name, text });
      } else {
        // Keep both sides inside list items, table cells and mixed paragraphs.
        const tag = parent.name === 'body' ? 'p' : 'span';
        nodes.wrapAll('<' + tag + '></' + tag + '>');
        items.push({ source: nodes.first().parent(), tag, text });
      }
    };
    for (const node of container.contents().toArray()) {
      if (node.type === 'tag' && split.has(node)) {
        flush();
        if (!media.has(node.name)) visit(node);
      } else if (node.type === 'text' || node.type === 'tag') {
        run.push(node);
      }
    }
    flush();
  }
  // Several sources return bare lines without paragraph markup. Keep line
  // breaks in prose while ignoring indentation around inline tags.
  for (const node of $('body, div, section, article, pre')
    .contents()
    .toArray()) {
    if (node.type !== 'text' || !node.data.includes('\n')) continue;
    const lines = node.data.split(/\r?\n/);
    if (lines.filter(line => line.trim()).length < 2) continue;
    const parts = $('<div></div>');
    lines.forEach((line, index) => {
      if (index) parts.append('<br>');
      parts.append($('<span></span>').text(line));
    });
    for (const br of parts.find('br').toArray()) split.add(br);
    $(node).replaceWith(parts.contents());
  }
  const body = $('body').get(0);
  if (body) visit(body);
  return items;
}

// Paid providers bill per character. When a reader opens a chapter during
// read-ahead, reuse the matching batch but render each caller's own HTML.
// GTX already shares individual requests and handles cancellation per caller.
const paidBatches = new Map<string, Promise<string[]>>();

export const translateHtml = async (
  html: string,
  targetLang: string,
  providerConfig?: TranslateProviderConfig,
): Promise<string> => {
  if (!html.trim() || !targetLang.trim()) {
    throw new Error('Missing chapter text or target language');
  }
  const $ = cheerio.load(sanitizeTranslationHtml(html));
  // A plugin may use the reader's class names for its own formatting.
  // Only reuse paired output, or a translated-only local EPUB.
  const translatedBlocks = $('.translated-text');
  if (translatedBlocks.length) {
    const originals = $('.original-text');
    const paired =
      originals.length === translatedBlocks.length &&
      translatedBlocks
        .toArray()
        .every(block => $(block).prev().hasClass('original-text'));
    const translatedOnly = providerConfig?.localBook && !originals.length;
    if ((paired || translatedOnly) && translatedBlocks.text().trim()) {
      const remainder = $('body').clone();
      remainder.find('.original-text, .translated-text').remove();
      if (!remainder.text().trim()) return $('body').html() ?? '';
    }
  }
  $('.original-text, .translated-text').removeClass(
    'original-text translated-text',
  );
  const items = collectParagraphs($);
  if (!items.length) throw new Error('No translatable chapter text');
  const texts = items.map(item => item.text);
  const translated = await translateTexts(texts, targetLang, providerConfig);
  if (translated.every((part, i) => part.trim() === texts[i])) {
    throw new Error('No complete translation returned');
  }
  const attributes = translationAttributes(targetLang);
  items.forEach(({ source, tag }, i) => {
    const target = $('<' + tag + '></' + tag + '>')
      .addClass('translated-text')
      .attr(attributes)
      .text(translated[i].trim());
    source.addClass('original-text').after(target);
  });
  return $('body').html() ?? '';
};

// Summaries are plain text. Keep blank lines and literal markup out of the HTML pipeline.
export async function translateSummary(
  summary: string,
  targetLang: string,
  config: TranslateProviderConfig,
) {
  const lines = summary.split(/\r\n?|\n/).map(line => line.trim());
  const texts = lines.filter(Boolean);
  if (!texts.length || !targetLang.trim()) {
    throw new Error('Missing summary or target language');
  }
  const translated = await translateTexts(texts, targetLang, config);
  let index = 0;
  return lines.map(line => (line ? translated[index++].trim() : '')).join('\n');
}

async function translateTexts(
  texts: string[],
  targetLang: string,
  providerConfig?: TranslateProviderConfig,
) {
  const providerId = providerConfig?.providerId ?? 'gtx';
  const request = () =>
    PROVIDERS[providerId].translateBatch(
      texts,
      targetLang,
      providerConfig?.apiKey,
      providerConfig?.extra,
      providerConfig,
    );
  let translated: string[];
  if (providerId === 'gtx') {
    translated = await request();
  } else {
    const key = JSON.stringify([
      providerId,
      targetLang,
      providerConfig?.apiKey,
      providerConfig?.extra,
      texts,
    ]);
    let pending = paidBatches.get(key);
    if (!pending) {
      pending = request().finally(() => paidBatches.delete(key));
      paidBatches.set(key, pending);
    }
    translated = await pending;
  }
  if (
    translated.length !== texts.length ||
    texts.some((_, i) => !translated[i]?.trim())
  ) {
    throw new Error('No complete translation returned');
  }
  return translated;
}
