import { TranslationError, type TranslationProvider } from './types';

export interface TranslateOptions {
  providers: TranslationProvider[];
  source: string;
  target: string;
  batchSize: number;
  requestDelayMs: number;
  timeoutMs: number;
  retryCount: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const MAX_PIECE_CHARS = 4000;
const PER_ITEM_OVERHEAD = 16;
const MAX_BACKOFF_MS = 30000;

const SENTENCE_PATTERN =
  /[^.!?\u3002\uFF01\uFF1F\u2026\n]+[.!?\u3002\uFF01\uFF1F\u2026]*\s*/g;

const abortedError = () =>
  new TranslationError('aborted', 'Translation cancelled');

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Cuts text into chunks of at most `limit` UTF-16 units without splitting a
 * character in the middle. Iterating a string yields whole code points, so an
 * emoji (a surrogate pair) always stays in one piece.
 */
const chunkByCodePoints = (text: string, limit: number): string[] => {
  const chunks: string[] = [];
  let current = '';
  for (const char of text) {
    if (current && current.length + char.length > limit) {
      chunks.push(current);
      current = '';
    }
    current += char;
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
};

/** Splits one long text on sentence boundaries so it fits a request. */
export const splitLongText = (text: string, limit: number): string[] => {
  if (text.length <= limit) {
    return [text];
  }
  const sentences = text.match(SENTENCE_PATTERN) ?? [text];
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > limit) {
      if (current) {
        pieces.push(current);
        current = '';
      }
      pieces.push(...chunkByCodePoints(sentence, limit));
    } else if (current.length + sentence.length > limit) {
      pieces.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current) {
    pieces.push(current);
  }
  return pieces.map(piece => piece.trim()).filter(Boolean);
};

export const makeBatches = (
  items: string[],
  maxItems: number,
  maxChars: number,
): string[][] => {
  const limit = Math.max(1, maxItems);
  const batches: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const item of items) {
    const cost = item.length + PER_ITEM_OVERHEAD;
    if (
      current.length &&
      (current.length >= limit || chars + cost > maxChars)
    ) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(item);
    chars += cost;
  }
  if (current.length) {
    batches.push(current);
  }
  return batches;
};

interface RunState {
  requests: number;
}

const requestWithRetry = async (
  provider: TranslationProvider,
  texts: string[],
  options: TranslateOptions,
  state: RunState,
): Promise<string[]> => {
  for (let attempt = 0; ; attempt++) {
    if (options.signal?.aborted) {
      throw abortedError();
    }
    if (state.requests > 0 && options.requestDelayMs > 0) {
      await delay(options.requestDelayMs, options.signal);
    }
    state.requests++;
    try {
      const result = await provider.translate({
        texts,
        source: options.source,
        target: options.target,
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });
      if (result.length !== texts.length) {
        throw new TranslationError(
          'countMismatch',
          'Provider returned a different number of items',
        );
      }
      return result;
    } catch (error) {
      if (
        !(error instanceof TranslationError) ||
        !error.retryable ||
        attempt >= options.retryCount
      ) {
        throw error;
      }
      const backoff = Math.min(
        MAX_BACKOFF_MS,
        Math.max(options.requestDelayMs, 500) * 2 ** attempt,
      );
      await delay(backoff + Math.floor(Math.random() * 250), options.signal);
    }
  }
};

/** On a count mismatch, halves the batch until the provider keeps it intact. */
const requestWithRecovery = async (
  provider: TranslationProvider,
  texts: string[],
  options: TranslateOptions,
  state: RunState,
): Promise<string[]> => {
  try {
    return await requestWithRetry(provider, texts, options, state);
  } catch (error) {
    if (
      error instanceof TranslationError &&
      error.kind === 'countMismatch' &&
      texts.length > 1
    ) {
      const middle = Math.ceil(texts.length / 2);
      const first = await requestWithRecovery(
        provider,
        texts.slice(0, middle),
        options,
        state,
      );
      const second = await requestWithRecovery(
        provider,
        texts.slice(middle),
        options,
        state,
      );
      return [...first, ...second];
    }
    throw error;
  }
};

const translateWithProvider = async (
  provider: TranslationProvider,
  batch: string[],
  options: TranslateOptions,
  state: RunState,
): Promise<string[]> => {
  const parts = makeBatches(
    batch,
    Math.min(options.batchSize, provider.maxBatchItems),
    provider.maxBatchChars,
  );
  const results: string[] = [];
  for (const part of parts) {
    results.push(
      ...(await requestWithRecovery(provider, part, options, state)),
    );
  }
  return results;
};

const translateBatch = async (
  batch: string[],
  options: TranslateOptions,
  state: RunState,
): Promise<string[]> => {
  let lastError: unknown;
  for (const provider of options.providers) {
    try {
      return await translateWithProvider(provider, batch, options, state);
    } catch (error) {
      if (error instanceof TranslationError && error.kind === 'aborted') {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new TranslationError('client', 'Translation failed');
};

/**
 * Translates texts in order. Identical texts are translated once, long texts
 * are split, batches are paced, retried with backoff and handed to the next
 * provider when the current one keeps failing.
 */
export const translateTexts = async (
  texts: string[],
  options: TranslateOptions,
): Promise<string[]> => {
  if (!options.providers.length) {
    throw new TranslationError('client', 'No translation provider configured');
  }

  const pieceMap = new Map<string, string[]>();
  const uniquePieces = new Set<string>();
  for (const text of texts) {
    if (pieceMap.has(text)) {
      continue;
    }
    const pieces = splitLongText(text, MAX_PIECE_CHARS);
    pieceMap.set(text, pieces);
    pieces.forEach(piece => uniquePieces.add(piece));
  }

  const pending = [...uniquePieces];
  const primary = options.providers[0];
  const batches = makeBatches(
    pending,
    Math.min(options.batchSize, primary.maxBatchItems),
    primary.maxBatchChars,
  );
  const translated = new Map<string, string>();
  const state: RunState = { requests: 0 };
  let done = 0;
  options.onProgress?.(0, pending.length);

  for (const batch of batches) {
    const result = await translateBatch(batch, options, state);
    batch.forEach((piece, index) => translated.set(piece, result[index]));
    done += batch.length;
    options.onProgress?.(done, pending.length);
  }

  return texts.map(text =>
    (pieceMap.get(text) ?? [text])
      .map(piece => translated.get(piece)?.trim() || piece)
      .join(' '),
  );
};
