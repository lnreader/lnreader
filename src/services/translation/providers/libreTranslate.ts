import { fetchJson } from '../http';
import { TranslationError, type TranslationProvider } from '../types';

export interface LibreTranslateConfig {
  baseUrl: string;
  apiKey?: string;
}

export const createLibreTranslateProvider = (
  config: LibreTranslateConfig,
): TranslationProvider => ({
  id: 'libreTranslate',
  maxBatchItems: 50,
  maxBatchChars: 5000,
  async translate({ texts, source, target, timeoutMs, signal }) {
    const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    if (!baseUrl) {
      throw new TranslationError(
        'client',
        'LibreTranslate server URL is not configured',
      );
    }
    const body: Record<string, unknown> = {
      q: texts,
      source,
      target,
      format: 'text',
    };
    if (config.apiKey) {
      body.api_key = config.apiKey;
    }
    const data = await fetchJson(
      `${baseUrl}/translate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      signal,
    );
    const value = (data as { translatedText?: unknown } | null)?.translatedText;
    if (
      Array.isArray(value) &&
      value.length === texts.length &&
      value.every(item => typeof item === 'string')
    ) {
      return value as string[];
    }
    if (typeof value === 'string' && texts.length === 1) {
      return [value];
    }
    throw new TranslationError(
      'countMismatch',
      'LibreTranslate returned an unexpected response',
    );
  },
});
