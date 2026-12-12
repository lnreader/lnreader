import { DomUtils, Parser, parseDocument } from 'htmlparser2';
import { useMMKVObject } from 'react-native-mmkv';
import { getMMKVObject } from '@utils/mmkv/mmkv';

/** Term as it appears in the source text → what the reader wants to see. */
export type Glossary = Record<string, string>;

type NovelRef = { pluginId: string; path: string };

// Keyed by plugin + path (not the DB id) so it survives backup/restore; MMKV keys are backed up as-is.
export const glossaryKey = (novel: NovelRef) =>
  `NOVEL_GLOSSARY_${novel.pluginId}_${novel.path}`;

export const getGlossary = (novel: NovelRef): Glossary =>
  getMMKVObject<Glossary>(glossaryKey(novel)) ?? {};

export const readerGlossary = (novel: NovelRef) => {
  const terms = getGlossary(novel);
  const pattern = Object.keys(terms)
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)
    .map(termPattern)
    .join('|');
  return { pattern, entries: Object.entries(terms) };
};

export const useGlossary = (key: string) => {
  const [glossary, setGlossary] = useMMKVObject<Glossary>(key);
  return [glossary ?? {}, setGlossary] as const;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Latin letters and digits. Scripts without spaces (CJK etc.) get no boundary check.
const WORD = 'A-Za-z0-9\\u00C0-\\u024F';
const WORD_CHAR = new RegExp(`[${WORD}]`);

/**
 * Regex source for one term: a term that starts or ends with a letter only
 * matches as a whole word there, so "Lin" leaves "Linda" alone.
 */
export const termPattern = (term: string) =>
  (WORD_CHAR.test(term[0]) ? `(?<![${WORD}])` : '') +
  escapeRegExp(term) +
  (WORD_CHAR.test(term[term.length - 1]) ? `(?![${WORD}])` : '');

// Same elements the reader leaves alone, so speech and exported books match it.
const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'textarea',
  'select',
  'button',
  'a',
]);

const decodeText = (raw: string) =>
  raw.includes('&') ? DomUtils.textContent(parseDocument(raw)) : raw;

/**
 * Replace every glossary term in the text of `html`, leaving tags,
 * attributes and untouched text exactly as they were. Terms are matched
 * against the decoded text, as the reader sees it. One pass, longest term
 * first, so "Lin Fan" wins over "Lin" and a replacement is never itself
 * replaced again.
 */
export const applyGlossary = (html: string, glossary: Glossary): string => {
  const map = new Map(Object.entries(glossary).filter(([term]) => term));
  if (!map.size) return html;
  const re = new RegExp(
    [...map.keys()]
      .sort((a, b) => b.length - a.length)
      .map(termPattern)
      .join('|'),
    'g',
  );
  let out = '';
  let copied = 0;
  let skipped = 0;
  const parser = new Parser(
    {
      onopentagname: name => {
        if (SKIPPED_TAGS.has(name)) skipped++;
      },
      onclosetag: name => {
        if (SKIPPED_TAGS.has(name) && skipped) skipped--;
      },
      ontext: raw => {
        if (skipped) return;
        const text = decodeText(raw);
        const replaced = text.replace(re, term => map.get(term)!);
        if (replaced === text) return;
        out += html.slice(copied, parser.startIndex) + escapeHtml(replaced);
        copied = parser.endIndex + 1;
      },
    },
    { decodeEntities: false },
  );
  parser.end(html);
  return out + html.slice(copied);
};

/**
 * Parse pasted glossary text: a JSON object {"term": "replacement"} or one
 * entry per line as "term = replacement" (also "=>" or a tab).
 * Returns null when nothing usable was found.
 */
export const parseGlossary = (input: string): Glossary | null => {
  const text = input.trim();
  if (!text) return null;
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text);
      const out: Glossary = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k.trim() && typeof v === 'string') out[k.trim()] = v;
      }
      return Object.keys(out).length ? out : null;
    } catch {
      return null;
    }
  }
  const out: Glossary = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(.+?)\s*(?:=>|=|\t)\s*(.*)$/);
    if (m && m[1].trim()) out[m[1].trim()] = m[2].trim();
  }
  return Object.keys(out).length ? out : null;
};
