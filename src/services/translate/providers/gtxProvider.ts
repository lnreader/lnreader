import type { TranslationProvider, TranslationRequestOptions } from '../types';
import { gtxQueue } from './gtxQueue';
import { translateParagraphs } from '../paragraphs';

const MAX_CHARS_PER_BATCH = 4800;
const SEPARATOR = '\n\n||||\n\n';

// Cache only successfully aligned short batches. Never store chapters or errors here.
const shortResults = new Map<string, string[]>();

function splitResponse(text: string, count: number): string[] | undefined {
  if (count === 1) return [text];
  // Google sometimes inserts spaces between pipes or drops one.
  const parts = text.split(/\s*(?:\|\s*){3,}/).map(part => part.trim());
  return parts.length === count && parts.every(Boolean) ? parts : undefined;
}

async function translateChunk(
  items: string[],
  targetLang: string,
  options?: TranslationRequestOptions,
  maySplit = true,
): Promise<string[]> {
  if (options?.signal?.aborted) throw new Error('Translation cancelled');
  const combined = items.join(SEPARATOR);
  const key =
    combined.length <= 500 ? JSON.stringify([targetLang, ...items]) : undefined;
  const cached = key && shortResults.get(key);
  if (cached) return cached;

  // HTTP errors must propagate. Only an otherwise successful response with lost
  // paragraph boundaries can be split, and only once per batch.
  const translated = await gtxQueue.request(combined, targetLang, options);
  const parts = splitResponse(translated, items.length);
  if (!parts) {
    if (!maySplit) {
      throw new Error('Google Free returned incomplete paragraphs');
    }
    const middle = Math.ceil(items.length / 2);
    const left = await translateChunk(
      items.slice(0, middle),
      targetLang,
      options,
      false,
    );
    const right = await translateChunk(
      items.slice(middle),
      targetLang,
      options,
      false,
    );
    return [...left, ...right];
  }
  if (key && parts.some((part, i) => part !== items[i])) {
    shortResults.set(key, parts);
    if (shortResults.size > 2000) {
      shortResults.delete(shortResults.keys().next().value!);
    }
  }
  return parts;
}

export const GtxProvider: TranslationProvider = {
  id: 'gtx',
  label: 'Google Translate (Free)',
  requiresKey: false,
  translateBatch: async (texts, targetLang, _apiKey, _extra, options) => {
    return translateParagraphs(texts, MAX_CHARS_PER_BATCH, async parts => {
      const results: string[] = [];
      for (const chunk of buildChunks(parts, MAX_CHARS_PER_BATCH)) {
        const translated = await translateChunk(chunk, targetLang, options);
        results.push(...translated);
        options?.onChunkComplete?.();
      }
      return results;
    });
  },
};

function* buildChunks(texts: string[], maxChars: number) {
  let current: string[] = [];
  let length = 0;
  for (const text of texts) {
    // A literal scene divider must not be mistaken for a batch boundary.
    if (/\|\s*\|\s*\|/.test(text)) {
      if (current.length) yield current;
      yield [text];
      current = [];
      length = 0;
      continue;
    }
    if (current.length && length + SEPARATOR.length + text.length > maxChars) {
      yield current;
      current = [];
      length = 0;
    }
    length += text.length + (current.length ? SEPARATOR.length : 0);
    current.push(text);
  }
  if (current.length) yield current;
}
