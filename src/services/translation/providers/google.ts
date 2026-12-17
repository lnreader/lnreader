import { fetchJson } from '../http';
import {
  TranslationError,
  type TranslateRequest,
  type TranslationProvider,
} from '../types';

// Unofficial, keyless endpoint used by the Google Translate web client.
// Google may change, throttle or block it at any time.
const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

export const parseGoogleResponse = (data: unknown): string => {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new TranslationError(
      'invalidResponse',
      'Unexpected Google Translate response',
    );
  }
  let output = '';
  for (const chunk of data[0] as unknown[]) {
    if (Array.isArray(chunk) && typeof chunk[0] === 'string') {
      output += chunk[0];
    }
  }
  if (!output) {
    throw new TranslationError(
      'invalidResponse',
      'Google Translate returned no text',
    );
  }
  return output;
};

const requestGoogle = async (
  text: string,
  { source, target, timeoutMs, signal }: TranslateRequest,
): Promise<string> => {
  const url =
    `${ENDPOINT}?client=gtx&sl=${encodeURIComponent(source)}` +
    `&tl=${encodeURIComponent(target)}&dt=t`;
  const data = await fetchJson(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: `q=${encodeURIComponent(text)}`,
    },
    timeoutMs,
    signal,
  );
  return parseGoogleResponse(data);
};

/** One request per text. Slower, but independent of marker handling. */
export const googleSimpleProvider: TranslationProvider = {
  id: 'googleSimple',
  maxBatchItems: 1,
  maxBatchChars: 4500,
  async translate(request) {
    const results: string[] = [];
    for (const text of request.texts) {
      results.push(await requestGoogle(text, request));
    }
    return results;
  },
};

const PERSIAN_DIGITS =
  '\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9';
const ARABIC_DIGITS =
  '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669';

const parseDigits = (value: string): number => {
  let result = '';
  for (const char of value) {
    const persian = PERSIAN_DIGITS.indexOf(char);
    const arabic = ARABIC_DIGITS.indexOf(char);
    result += persian >= 0 ? persian : arabic >= 0 ? arabic : char;
  }
  return Number(result);
};

export const joinWithMarkers = (texts: string[]): string =>
  texts
    .map((text, index) => (index === 0 ? text : `\n[[#${index}]]\n${text}`))
    .join('');

/**
 * Splits a translated batch back into its parts. Markers are matched
 * tolerantly because the target language may turn digits into Persian or
 * Arabic-Indic digits and add spaces. Throws countMismatch when a marker was
 * lost so the engine can retry with a smaller batch.
 */
export const splitByMarkers = (translated: string, expected: number) => {
  const pattern = /\s*\[\[\s*#\s*([0-9\u0660-\u0669\u06F0-\u06F9]+)\s*\]\]\s*/g;
  const parts: string[] = [];
  let last = 0;
  let next = 1;
  for (const match of translated.matchAll(pattern)) {
    if (parseDigits(match[1]) !== next) {
      continue;
    }
    const index = match.index ?? 0;
    parts.push(translated.slice(last, index));
    last = index + match[0].length;
    next++;
  }
  parts.push(translated.slice(last));
  if (parts.length !== expected) {
    throw new TranslationError(
      'countMismatch',
      'Batch markers were not preserved by the translator',
    );
  }
  return parts.map(part => part.trim());
};

/** Many texts per request, separated by numbered markers. */
export const googleEnhancedProvider: TranslationProvider = {
  id: 'googleEnhanced',
  maxBatchItems: 40,
  maxBatchChars: 4500,
  async translate(request) {
    if (request.texts.length === 1) {
      return [await requestGoogle(request.texts[0], request)];
    }
    const translated = await requestGoogle(
      joinWithMarkers(request.texts),
      request,
    );
    return splitByMarkers(translated, request.texts.length);
  },
};
