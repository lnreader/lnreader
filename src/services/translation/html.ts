import * as cheerio from 'cheerio';

interface DomNode {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: DomNode[];
  parent?: DomNode | null;
  prev?: DomNode | null;
  next?: DomNode | null;
}

interface TextEntry {
  node: DomNode;
  leading: string;
  text: string;
  trailing: string;
}

const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'textarea',
  'code',
  'svg',
  'math',
]);

// Languages written right to left (primary subtag of the language code).
const RTL_LANGUAGES = new Set([
  'ar',
  'fa',
  'he',
  'ur',
  'ps',
  'sd',
  'ug',
  'yi',
  'dv',
  'ckb',
]);

export const isRtlLanguage = (language: string): boolean =>
  RTL_LANGUAGES.has(language.toLowerCase().split('-')[0]);

// Letters and CJK / Arabic-script characters; skips "***", numbers, dashes.
const TRANSLATABLE = /[A-Za-z\u00C0-\u1FFF\u2C00-\uFFFF]/;

const prepare = (html: string) => {
  const $ = cheerio.load(html, null, false);
  const entries: TextEntry[] = [];

  const walk = (node: DomNode) => {
    if (node.type === 'text') {
      const raw = node.data ?? '';
      const text = raw.trim();
      if (text && TRANSLATABLE.test(text)) {
        const start = raw.indexOf(text);
        entries.push({
          node,
          leading: raw.slice(0, start),
          text,
          trailing: raw.slice(start + text.length),
        });
      }
      return;
    }
    if (node.type !== 'tag') {
      return;
    }
    if (node.name && SKIPPED_TAGS.has(node.name)) {
      return;
    }
    if (node.attribs?.translate === 'no') {
      return;
    }
    node.children?.forEach(walk);
  };

  const root = $.root().get(0) as unknown as DomNode | undefined;
  root?.children?.forEach(walk);
  return { $, entries };
};

/**
 * Inserts nodes right after `node`. Cheerio's own after() does nothing for
 * text nodes, so the sibling list and links are updated directly.
 */
const insertAfter = (node: DomNode, inserted: DomNode[]) => {
  const parent = node.parent;
  if (!parent?.children || !inserted.length) {
    return;
  }
  const index = parent.children.indexOf(node);
  if (index === -1) {
    return;
  }
  const following = node.next ?? null;
  parent.children.splice(index + 1, 0, ...inserted);
  let previous: DomNode = node;
  for (const item of inserted) {
    item.parent = parent;
    item.prev = previous;
    previous.next = item;
    previous = item;
  }
  previous.next = following;
  if (following) {
    following.prev = previous;
  }
};

/** Visible text segments of a chapter, in document order. */
export const extractTexts = (html: string): string[] =>
  prepare(html).entries.map(entry => entry.text);

/**
 * Puts translations back into the chapter. Only text nodes are touched, so
 * tags, attributes, URLs, images, scripts and styles stay exactly as they are.
 * `translations` must match extractTexts(html) one to one. The text direction
 * follows the target language: right to left for Persian, Arabic and so on,
 * left to right otherwise.
 */
export const applyTranslations = (
  html: string,
  translations: string[],
  mode: 'translated' | 'bilingual',
  language: string,
): string => {
  const { $, entries } = prepare(html);
  const direction = isRtlLanguage(language) ? 'rtl' : 'ltr';

  entries.forEach((entry, index) => {
    const translation = translations[index]?.trim();
    if (!translation) {
      return;
    }
    if (mode === 'translated') {
      entry.node.data = entry.leading + translation + entry.trailing;
      return;
    }
    const span = $('<span class="lnr-translation"></span>')
      .attr('dir', direction)
      .attr('lang', language)
      .text(translation)
      .get(0) as unknown as DomNode;
    const lineBreak = $('<br>').get(0) as unknown as DomNode;
    insertAfter(entry.node, [lineBreak, span]);
  });

  if (mode === 'translated') {
    $.root().children().attr('dir', direction).attr('lang', language);
  }
  return $.html();
};
