import { translatePaidBatch } from '../paragraphs';
import { TranslationProvider } from '../types';

const BASE_URL = 'https://translation.googleapis.com/language/translate/v2';
const MAX_CHARS_PER_BATCH = 4500;

/**
 * Google Cloud Translation API v2 provider.
 * Requires an API key from Google Cloud Console.
 * Supports batch translation via JSON body.
 */
export const GoogleProvider: TranslationProvider = {
  id: 'google',
  label: 'Google Cloud Translate',
  requiresKey: true,

  translateBatch: async (texts, targetLang, apiKey) => {
    if (!apiKey) throw new Error('Google Cloud API key not configured');
    if (texts.length === 0) return [];

    return translatePaidBatch(texts, MAX_CHARS_PER_BATCH, 128, b =>
      callGoogle(b, targetLang, apiKey),
    );
  },
};

async function callGoogle(
  texts: string[],
  targetLang: string,
  apiKey: string,
): Promise<string[]> {
  const res = await fetch(`${BASE_URL}?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts, target: targetLang, format: 'text' }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message ?? `Google Cloud API error ${res.status}`,
    );
  }
  const data = await res.json();
  const translations = data?.data?.translations;
  if (!Array.isArray(translations)) {
    throw new Error('Incomplete translation batch');
  }
  return translations.map((t: any) => t?.translatedText ?? '');
}
