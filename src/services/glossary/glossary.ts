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

/**
 * Replace every glossary term in the text of `html`, leaving tags and
 * attributes alone. One pass, longest term first, so "Lin Fan" wins over
 * "Lin" and a replacement is never itself replaced again.
 */
export const applyGlossary = (html: string, glossary: Glossary): string => {
  const entries = Object.entries(glossary)
    .filter(([term]) => term)
    .map(([term, to]) => [escapeHtml(term), escapeHtml(to)] as const)
    .sort((a, b) => b[0].length - a[0].length);
  if (!entries.length) return html;
  const map = new Map(entries);
  const re = new RegExp(entries.map(([t]) => termPattern(t)).join('|'), 'g');
  return html.replace(
    /(<[^>]*>)|([^<]+)/g,
    (_m, tag, text) => tag ?? text.replace(re, (t: string) => map.get(t)!),
  );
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
