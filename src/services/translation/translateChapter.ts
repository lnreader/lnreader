/**
 * Chapter translation orchestrator.
 *
 * Owns the sequence the providers deliberately don't know about: segmenting
 * the document, chunking it, pacing requests, arming per-request timeouts, and
 * — the part that matters most for spec §7's resilience requirement —
 * surviving a failed chunk.
 *
 * A chunk that fails leaves its segments in the source language and records
 * the failure. The chapter still renders, the user can see that part of it
 * didn't translate, and a retry re-runs only the chunks that failed.
 */
import { sleep } from '@utils/sleep';

import { withOfflineAttribution } from './attribution';
import {
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MAX_PARALLEL_TRANSLATIONS,
  DEFAULT_REQUEST_DELAY_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  clampParallelTranslations,
  splitIntoChunks,
  type TranslationChunk,
} from './chunking';
import { segmentHtml } from './htmlSegments';
import {
  identifyChapterLanguage,
  missingModels,
  missingModelsMessage,
} from './onDeviceModels';
import { getTranslationProvider } from './providers';
import { getApiKey } from './secureStorage';
import { writeTranslatedChapter, type ChapterLocation } from './storage';
import {
  TranslationError,
  providerOrigin,
  type SourceLanguage,
  type TranslationConfig,
} from './types';

export interface ChunkFailure {
  chunkIndex: number;
  /** Segment range left untranslated, for surfacing "paragraphs 40–80 failed". */
  start: number;
  count: number;
  kind: TranslationError['kind'];
  retryable: boolean;
  message: string;
}

export interface TranslateChapterOptions {
  html: string;
  config: TranslationConfig;
  targetLang: string;
  sourceLang?: SourceLanguage;
  chunkSize?: number;
  requestDelayMs?: number;
  requestTimeoutMs?: number;
  /** Concurrent chunk requests. Ignored for non-local providers. */
  maxParallel?: number;
  /** Cancels the whole run — e.g. the reader navigating away. */
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
  /** Restricts the run to these chunk indices, for retrying failures. */
  onlyChunks?: ReadonlySet<number>;
}

export interface TranslateChapterResult {
  html: string;
  totalChunks: number;
  failures: ChunkFailure[];
  /** True when every chunk succeeded. */
  complete: boolean;
  /** True when nothing in the document needed translating. */
  empty: boolean;
  /** Set when the chapter is already in the target language. */
  inTargetLanguage?: boolean;
}

/**
 * Races a provider call against the configured timeout.
 *
 * The timer is always cleared, including on the success path — an outstanding
 * timer would keep a handle alive and could abort a controller the next chunk
 * is no longer using.
 */
const withTimeout = async <T>(
  timeoutMs: number | undefined,
  externalSignal: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController();
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', forwardAbort);

  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', forwardAbort);
  }
};

const toChunkFailure = (
  chunk: TranslationChunk,
  error: unknown,
): ChunkFailure => {
  const translationError =
    error instanceof TranslationError
      ? error
      : new TranslationError(
          'bad-response',
          error instanceof Error ? error.message : String(error),
        );

  return {
    chunkIndex: chunk.index,
    start: chunk.start,
    count: chunk.texts.length,
    kind: translationError.kind,
    retryable: translationError.retryable,
    message: translationError.message,
  };
};

export const translateChapterHtml = async ({
  html,
  config,
  targetLang,
  sourceLang = 'auto',
  chunkSize = DEFAULT_CHUNK_SIZE,
  requestDelayMs = DEFAULT_REQUEST_DELAY_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxParallel = DEFAULT_MAX_PARALLEL_TRANSLATIONS,
  signal,
  onProgress,
  onlyChunks,
}: TranslateChapterOptions): Promise<TranslateChapterResult> => {
  const { segments, rebuild } = segmentHtml(html);

  if (segments.length === 0) {
    return {
      html,
      totalChunks: 0,
      failures: [],
      complete: true,
      empty: true,
    };
  }

  const provider = getTranslationProvider(config.provider);
  // The delay and the timeout are there for a server's sake. On the device
  // there is no rate limit to respect, and a slow phone is not a dead server.
  const onDevice = providerOrigin(config.provider) === 'offline';
  const delayMs = onDevice ? 0 : requestDelayMs;
  const timeoutMs = onDevice ? undefined : requestTimeoutMs;
  const apiKey = onDevice ? undefined : await getApiKey(config.provider);

  if (provider.requiresApiKey(config) && !apiKey) {
    throw new TranslationError(
      'auth',
      `No API key is configured for ${config.provider}.`,
    );
  }

  // Detected once for the chapter: a chunk may hold only a line or two, too
  // little to recognise.
  const source =
    onDevice && sourceLang === 'auto'
      ? await identifyChapterLanguage(segments)
      : sourceLang;

  if (onDevice) {
    if (source === targetLang) {
      return {
        html,
        totalChunks: 0,
        failures: [],
        complete: true,
        empty: false,
        inTargetLanguage: true,
      };
    }
    // Inside a chunk this would be absorbed as a failure that no retry fixes.
    const missing = await missingModels(source, targetLang);
    if (missing.length) {
      throw new TranslationError('config', missingModelsMessage(missing));
    }
  }

  const chunks = splitIntoChunks(segments, chunkSize);
  const pending = onlyChunks
    ? chunks.filter(chunk => onlyChunks.has(chunk.index))
    : chunks;

  const translations = new Array<string | undefined>(segments.length);
  const failures: ChunkFailure[] = [];
  let completed = 0;

  /** Translates one chunk, writing results in place. Never throws per-chunk. */
  const runChunk = async (chunk: TranslationChunk) => {
    try {
      const result = await withTimeout(timeoutMs, signal, chunkSignal =>
        provider.translateBatch(chunk.texts, {
          config,
          apiKey,
          sourceLang: source,
          targetLang,
          signal: chunkSignal,
        }),
      );

      // Providers are contracted to return a same-length array, but a
      // third-party response is untrusted input — verify rather than write
      // misaligned text back into the document.
      if (result.length !== chunk.texts.length) {
        throw new TranslationError(
          'bad-response',
          `Provider returned ${result.length} segments for ${chunk.texts.length} inputs.`,
        );
      }

      for (let j = 0; j < result.length; j++) {
        translations[chunk.start + j] = result[j];
      }
    } catch (error) {
      // A cancelled run stops immediately; only per-chunk faults are absorbed.
      if (signal?.aborted) {
        throw new TranslationError('timeout', 'Translation was cancelled.');
      }
      failures.push(toChunkFailure(chunk, error));
    }

    completed += 1;
    onProgress?.(completed, pending.length);
  };

  /**
   * Parallelism is a local-engine-only control: firing concurrent requests at
   * a rate-limited cloud API just converts throughput into 429s. Cloud
   * providers therefore stay strictly sequential regardless of the setting.
   */
  const parallel = provider.isLocal
    ? Math.min(clampParallelTranslations(maxParallel), pending.length)
    : 1;

  if (parallel > 1) {
    // Workers pull from a shared cursor so a slow chunk doesn't stall a lane
    // that could be doing useful work. The inter-request delay is skipped:
    // it exists to respect cloud rate limits, which is precisely the case
    // this branch never runs in.
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        if (signal?.aborted) {
          throw new TranslationError('timeout', 'Translation was cancelled.');
        }
        const index = cursor++;
        if (index >= pending.length) {
          return;
        }
        await runChunk(pending[index]);
      }
    };
    await Promise.all(Array.from({ length: parallel }, () => worker()));
  } else {
    for (let i = 0; i < pending.length; i++) {
      if (signal?.aborted) {
        throw new TranslationError('timeout', 'Translation was cancelled.');
      }

      await runChunk(pending[i]);

      // Pace requests to the same provider, but never pay the delay after the
      // final chunk.
      if (delayMs > 0 && i < pending.length - 1) {
        await sleep(delayMs);
      }
    }
  }

  const translatedHtml = rebuild(translations);

  return {
    html:
      onDevice && failures.length < pending.length
        ? withOfflineAttribution(translatedHtml)
        : translatedHtml,
    totalChunks: chunks.length,
    failures,
    complete: failures.length === 0,
    empty: false,
  };
};

/**
 * Translates a chapter and caches the result on disk.
 *
 * Only a complete translation is cached. Both the reader and the bulk task
 * treat a cached file as finished and never revisit it, so caching a partial
 * result would leave its failed paragraphs untranslated for good after a
 * transient outage. A partial result is still returned, so the caller can
 * show it, and the next attempt translates the chapter again.
 */
export const translateChapter = async (
  location: ChapterLocation,
  options: TranslateChapterOptions,
): Promise<TranslateChapterResult> => {
  const result = await translateChapterHtml(options);

  if (result.complete && !result.empty && !result.inTargetLanguage) {
    await writeTranslatedChapter(
      location,
      options.targetLang,
      result.html,
      providerOrigin(options.config.provider),
    );
  }

  return result;
};
