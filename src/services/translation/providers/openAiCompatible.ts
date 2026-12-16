import { fetchJson } from '../http';
import { TranslationError, type TranslationProvider } from '../types';

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
}

const LANGUAGE_NAMES: Record<string, string> = {
  fa: 'Persian (Farsi)',
  en: 'English',
  ar: 'Arabic',
};

const parseJsonArray = (content: string): unknown => {
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new TranslationError(
      'invalidResponse',
      'Model did not return valid JSON',
    );
  }
};

/**
 * Works with any server that implements POST {baseUrl}/chat/completions:
 * OpenAI, DeepSeek, Ollama (http://host:11434/v1) and similar.
 */
export const createOpenAiCompatibleProvider = (
  config: OpenAiCompatibleConfig,
): TranslationProvider => ({
  id: 'openAiCompatible',
  maxBatchItems: 30,
  maxBatchChars: 6000,
  async translate({ texts, source, target, timeoutMs, signal }) {
    const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    if (!baseUrl || !config.model) {
      throw new TranslationError(
        'client',
        'Server URL or model is not configured',
      );
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.apiKey) {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }
    const language = LANGUAGE_NAMES[target] ?? target;
    const sourceNote =
      source === 'auto' ? 'Detect the source language.' : `Source: ${source}.`;
    const data = await fetchJson(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                `Translate light novel text into ${language}. ${sourceNote} ` +
                'The user sends a JSON array of strings. Reply with only a JSON ' +
                'array of the same length with the translations in the same ' +
                'order. Keep names consistent and add no notes.',
            },
            { role: 'user', content: JSON.stringify(texts) },
          ],
        }),
      },
      timeoutMs,
      signal,
    );
    const content = (
      data as {
        choices?: { message?: { content?: unknown } }[];
      } | null
    )?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new TranslationError(
        'invalidResponse',
        'Server returned no message content',
      );
    }
    const parsed = parseJsonArray(content);
    if (
      !Array.isArray(parsed) ||
      parsed.length !== texts.length ||
      !parsed.every(item => typeof item === 'string')
    ) {
      throw new TranslationError(
        'countMismatch',
        'Model returned a different number of items',
      );
    }
    return parsed as string[];
  },
});
