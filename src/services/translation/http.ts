import { TranslationError } from './types';

const statusError = (status: number): TranslationError => {
  if (status === 429) {
    return new TranslationError(
      'rateLimited',
      'Rate limited (HTTP 429)',
      status,
    );
  }
  if (status >= 500) {
    return new TranslationError(
      'server',
      `Server error (HTTP ${status})`,
      status,
    );
  }
  return new TranslationError(
    'client',
    `Request rejected (HTTP ${status})`,
    status,
  );
};

/**
 * Fetches JSON with a timeout and an optional external abort signal.
 * Error messages never include the request or response body, so chapter text
 * and API keys cannot leak into logs.
 */
export const fetchJson = async (
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> => {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onAbort);
    }
  }

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw statusError(response.status);
    }
    try {
      return await response.json();
    } catch {
      throw new TranslationError(
        'invalidResponse',
        'Response was not valid JSON',
      );
    }
  } catch (error) {
    if (error instanceof TranslationError) {
      throw error;
    }
    if (signal?.aborted) {
      throw new TranslationError('aborted', 'Translation cancelled');
    }
    if (timedOut) {
      throw new TranslationError('network', 'Request timed out');
    }
    throw new TranslationError('network', 'Network request failed');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
};
