import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { TranslationScope } from '@hooks/persisted/useTranslateSettings';

const INLINE_NODE_NAMES = new Set([
  '#text',
  'B',
  'I',
  'SPAN',
  'EM',
  'BR',
  'STRONG',
  'A',
  'MARK',
]);

const nodeName = (node: AnyNode) =>
  node.type === 'text'
    ? '#text'
    : 'name' in node
      ? node.name.toUpperCase()
      : '';

const isElement = (node: AnyNode): node is Element => node.type === 'tag';

const isReadable = (element: Element) => {
  const name = element.name.toUpperCase();
  if (name !== 'SPAN' && INLINE_NODE_NAMES.has(name)) return false;
  if (element.childNodes.length === 0) return false;
  return element.childNodes.every(child =>
    INLINE_NODE_NAMES.has(nodeName(child)),
  );
};

export const normalizeTtsText = (text: string) => {
  if (!text) return '';
  const normalized = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    // Keep in step with tts.normalizeText in assets/reader/js/core.js, which
    // builds the queue for the chapter shown in the WebView.
    .replace(/\.{2,}/g, '…')
    .replace(
      /(?<![\p{L}\p{N}<])<+((?:[^<>]|(?<=[-=])>)*[^\s<>])>+(?![\p{L}\p{N}>])/gu,
      ' $1 ',
    )
    .replace(
      /(?:(?<!\p{Nd})\*|\*(?!\p{Nd})|[\p{Ps}\p{Pe}＊⁎⁑⁂•‣◦⁃∙|｜_＿※†‡¶«»‹›])[\ufe0e\ufe0f]*|[\u231a\u231b\u2328\u23cf\u23e9-\u23f3\u23f8-\u23fa\u2500-\u263f\u2641\u2643-\u265f\u2668-\u2704\u2706-\u2712\u2715\u2719-\u274b\u274d-\u2775\u2794\u2798-\u27bf\u2b00-\u2bff\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f1e6}-\u{1f1ff}\u{1f300}-\u{1faff}](?:[\ufe0e\ufe0f]|\u200d[\u2640\u2642]?)*/gu,
      ' ',
    )
    .replace(/\s*([.,!?;:])\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .trim();

  const dashOnlyText = normalized.replace(/\s/g, '');
  if (
    dashOnlyText.length >= 3 &&
    /^[\-‐‑‒–—―−⁓⸺⸻﹘﹣－]+$/u.test(dashOnlyText)
  ) {
    return '';
  }
  return normalized;
};

const collectReadableText = (
  $: CheerioAPI,
  element: Element,
  queue: string[],
) => {
  const block = $(element);
  if (
    block.is('.original-text, .translated-text') ||
    (isReadable(element) &&
      !block.find('.original-text, .translated-text').length)
  ) {
    const readable = $(element).clone();
    readable.find('br').replaceWith(' ');
    const text = normalizeTtsText(readable.text());
    if (text) queue.push(text);
    return;
  }
  element.childNodes.filter(isElement).forEach(child => {
    collectReadableText($, child, queue);
  });
};

/** Builds the same flat paragraph queue as the reader WebView without executing DOM scripts. */
export const buildTtsQueueFromHtml = (
  html: string,
  scope: TranslationScope = 'both',
): string[] => {
  const $ = load(`<div id="lnreader-tts-root">${html}</div>`, null, false);
  const root = $('#lnreader-tts-root').get(0);
  if (!root || !isElement(root)) return [];
  $('script, style, [hidden]').remove();
  if (scope === 'translation') $('.original-text').remove();
  if (scope === 'original') $('.translated-text').remove();
  const queue: string[] = [];
  collectReadableText($, root, queue);
  return queue;
};

/**
 * The share of the chapter's text, as a percentage, up to the end of the
 * paragraph at `index`. The reader saves progress as the share of the chapter
 * scrolled past the bottom of the screen, so this keeps that paragraph in view
 * when the chapter reopens; a share of paragraphs would not, as their lengths
 * differ.
 */
export const ttsQueueProgress = (queue: string[], index: number) => {
  let total = 0;
  let spoken = 0;
  queue.forEach((text, i) => {
    total += text.length;
    if (i <= index) {
      spoken = total;
    }
  });
  return total > 0 ? Math.floor((spoken / total) * 100) : 0;
};
