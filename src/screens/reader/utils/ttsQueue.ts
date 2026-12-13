import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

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
    .replace(/(?<![\p{L}\p{N}<])<+([^<>]*[^\s<>])>+(?![\p{L}\p{N}>])/gu, ' $1 ')
    .replace(
      /(?<!\p{Nd})\*|\*(?!\p{Nd})|[\p{Ps}\p{Pe}＊⁎⁑⁂•‣◦⁃∙\u2500-\u25ff\u2605\u2606\u2619-\u261f\u2669-\u266c\u269d\u26aa\u26ab\u2700-\u2704\u270e-\u2712\u2719-\u2720\u2722-\u274b\u274d\u274f-\u2752\u2756\u2758-\u2763\u2765-\u2767\u2794\u2798-\u27bf|｜_＿※†‡¶«»‹›]|[\u2b00-\u2bff\u{1f300}-\u{1faff}][\ufe0f\u200d]*/gu,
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
  if (isReadable(element)) {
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
export const buildTtsQueueFromHtml = (html: string): string[] => {
  const $ = load(`<div id="lnreader-tts-root">${html}</div>`, null, false);
  const root = $('#lnreader-tts-root').get(0);
  if (!root || !isElement(root)) return [];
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
