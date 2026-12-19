import { useCallback } from 'react';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useTranslateSettings } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import { isOffline } from '@services/backgroundTasks/connectivity';
import { showToast } from '@utils/showToast';
import { NOVEL_STORAGE } from '@utils/Storages';
import { translateHtml } from '@utils/translate';
import { repairCachedImages } from '@services/translate/chapterImages';
import {
  findCachedTranslation,
  hasTranslationFile,
  saveTranslationToCache,
  translationKey,
} from '@services/translate/translationCache';
import { getProviderConfig } from '@services/translate/providerConfig';
import { GtxCooldownError } from '@services/translate/providers/gtxQueue';
import { backgroundTasks } from '@services/backgroundTasks/backgroundTasks';
import { sanitizeChapterText } from '../utils/sanitizeChapterText';

export type ChapterContent = { html: string; offlineOriginal?: boolean };
export type ChapterLoad = ChapterContent & {
  pending?: Promise<ChapterContent>;
};

export function useReaderTranslation(
  novel: NovelInfo,
  loadChapterHtml: (chapter: ChapterInfo) => string | Promise<string>,
  incognitoMode: boolean,
) {
  const {
    translateEnabled,
    downloadNextTranslation = false,
    translateTargetLanguage,
    translateProvider,
    deeplPlan,
    microsoftRegion,
  } = useTranslateSettings();

  const getTranslationKey = useCallback(
    (chapterId: number) =>
      translationKey({ id: novel.id, pluginId: novel.pluginId }, chapterId, {
        translateTargetLanguage,
        translateProvider,
      }),
    [novel.id, novel.pluginId, translateTargetLanguage, translateProvider],
  );

  const readAhead =
    translateEnabled && downloadNextTranslation && !incognitoMode;

  const prefetchChapter = useCallback(
    async (nextChapter: ChapterInfo, isStale: () => boolean) => {
      if (readAhead) {
        // A validated dual file already contains both texts, even if the
        // original has since been removed. Don't fetch it again.
        if (await findCachedTranslation(getTranslationKey(nextChapter.id))) {
          return;
        }
        if (!isStale()) {
          await backgroundTasks.enqueueNextTranslation(novel, nextChapter);
        }
        return;
      }
      if (
        translateEnabled &&
        (await hasTranslationFile(getTranslationKey(nextChapter.id)))
      ) {
        return;
      }
      if (!isStale()) await loadChapterHtml(nextChapter);
    },
    [getTranslationKey, loadChapterHtml, novel, readAhead, translateEnabled],
  );

  const translateChapter = useCallback(
    async (
      chap: ChapterInfo,
      signal?: AbortSignal,
      preview = false,
    ): Promise<ChapterLoad> => {
      if (!translateEnabled) return { html: await loadChapterHtml(chap) };
      const key = getTranslationKey(chap.id);
      // Dual HTML contains both texts. It can be read even if the original
      // was never downloaded and the source is unreachable.
      const cached = await findCachedTranslation(key);
      if (signal?.aborted) return { html: '' };
      if (cached) {
        const safe = sanitizeChapterText(
          novel.pluginId,
          novel.name,
          chap.name,
          cached.html,
          true,
        );
        const html = await repairCachedImages(
          safe,
          `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chap.id}/index.html`,
          novel.pluginId === 'local',
        );
        return { html };
      }
      const html = await loadChapterHtml(chap);
      if (await isOffline()) return { html, offlineOriginal: true };
      if (signal?.aborted) return { html };
      const finish = async (): Promise<ChapterContent> => {
        try {
          const providerConfig = await getProviderConfig(
            translateProvider ?? 'gtx',
            { deeplPlan, microsoftRegion },
            signal,
          );
          if (signal?.aborted) return { html };
          const finalText = await translateHtml(html, translateTargetLanguage, {
            ...providerConfig,
            localBook: novel.pluginId === 'local',
          });
          if (signal?.aborted) return { html };
          try {
            await saveTranslationToCache(key, finalText);
          } catch {
            if (!signal?.aborted) {
              showToast(getString('translation.saveFailed'));
            }
          }
          return { html: finalText };
        } catch (failure) {
          if (
            !signal?.aborted &&
            !(failure instanceof GtxCooldownError) &&
            (await isOffline())
          ) {
            return { html, offlineOriginal: true };
          }
          if (!signal?.aborted) {
            showToast(
              failure instanceof GtxCooldownError
                ? getString('translation.googlePaused', {
                    time: new Date(failure.retryAt).toLocaleString(),
                  })
                : getString('translation.failed'),
            );
          }
          return { html };
        }
      };
      // TTS transitions need the complete text before building their queue.
      return preview ? { html, pending: finish() } : finish();
    },
    [
      getTranslationKey,
      loadChapterHtml,
      novel.id,
      novel.pluginId,
      novel.name,
      translateEnabled,
      translateTargetLanguage,
      translateProvider,
      deeplPlan,
      microsoftRegion,
    ],
  );

  return { translateEnabled, readAhead, translateChapter, prefetchChapter };
}
