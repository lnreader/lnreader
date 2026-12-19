import { translatePaidBatch } from '../paragraphs';
import { TranslationProvider } from '../types';

const URLS = {
  free: 'https://api-free.deepl.com/v2/translate',
  pro: 'https://api.deepl.com/v2/translate',
};
const MAX_CHARS_PER_BATCH = 20_000;

function deepLTargetLanguage(language: string) {
  const code = language.toUpperCase().replace('_', '-');
  // Make DeepL's defaults explicit without overriding a regional choice.
  if (code === 'EN') return 'EN-US';
  if (code === 'PT') return 'PT-PT';
  return code;
}

/**
 * DeepL translation provider.
 * Requires an API key. Supports free and pro plans (different base URLs).
 * Pass { plan: 'free' | 'pro' } in the extra param.
 */
export const DeepLProvider: TranslationProvider = {
  id: 'deepl',
  label: 'DeepL',
  requiresKey: true,

  translateBatch: async (texts, targetLang, apiKey, extra) => {
    if (!apiKey) throw new Error('DeepL API key not configured');
    if (texts.length === 0) return [];

    const plan = (extra?.plan as 'free' | 'pro') ?? 'free';
    const url = URLS[plan];

    return translatePaidBatch(texts, MAX_CHARS_PER_BATCH, 50, b =>
      callDeepL(b, targetLang, apiKey, url),
    );
  },
};

async function callDeepL(
  texts: string[],
  targetLang: string,
  apiKey: string,
  baseUrl: string,
): Promise<string[]> {
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `DeepL-Auth-Key ${apiKey}`,
    },
    body: JSON.stringify({
      text: texts,
      target_lang: deepLTargetLanguage(targetLang),
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.message ?? `DeepL error ${res.status}`);
  }
  const data = await res.json();
  const translations = data?.translations;
  if (!Array.isArray(translations)) {
    throw new Error('Incomplete translation batch');
  }
  return translations.map((t: any) => t?.text ?? '');
}
