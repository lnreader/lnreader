import { hashString, readTranslations, writeTranslations } from './cache';
import { translateTexts } from './engine';
import { applyTranslations, extractTexts } from './html';
import { createProviders } from './providers';
import type { TranslationSettings } from './types';

export interface ChapterTranslationRequest {
  novelId: number;
  chapterId: number;
  html: string;
  settings: TranslationSettings;
  mode: 'translated' | 'bilingual';
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Returns the chapter HTML in the requested mode. A saved translation is
 * reused without any network request; otherwise the chapter is translated
 * and saved before returning.
 */
export const translateChapter = async ({
  novelId,
  chapterId,
  html,
  settings,
  mode,
  signal,
  onProgress,
}: ChapterTranslationRequest): Promise<string> => {
  const texts = extractTexts(html);
  if (!texts.length) {
    return html;
  }

  const key = { novelId, chapterId, language: settings.targetLanguage };
  const sourceHash = hashString(html);
  let translations = await readTranslations(key, sourceHash, texts.length);

  if (!translations) {
    translations = await translateTexts(texts, {
      providers: createProviders(settings),
      source: settings.sourceLanguage,
      target: settings.targetLanguage,
      batchSize: settings.batchSize,
      requestDelayMs: settings.requestDelayMs,
      timeoutMs: settings.timeoutMs,
      retryCount: settings.retryCount,
      signal,
      onProgress,
    });
    await writeTranslations(key, sourceHash, translations);
  }

  return applyTranslations(html, translations, mode, settings.targetLanguage);
};
