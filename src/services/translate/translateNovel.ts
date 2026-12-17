import { NOVEL_STORAGE } from '@utils/Storages';
import { getPlugin } from '@plugins/pluginManager';
import { getString } from '@i18n/translations';
import { getChapter } from '@database/queries/ChapterQueries';
import { getNovelById } from '@database/queries/NovelQueries';
import type {
  BackgroundTaskExecutionContext,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import {
  TRANSLATE_SETTINGS,
  TranslateSettings,
  initialTranslateSettings,
  getProviderApiKey,
} from '@hooks/persisted/useTranslateSettings';
import {
  translateHtml,
  saveTranslationToCache,
  getCachedTranslation,
  TranslateProviderConfig,
  chapterTranslationSemaphore,
} from '@utils/translate';

export const translateNovel = async (
  {
    novelId,
    novelName,
    chapterIds,
  }: { novelId: number; novelName: string; chapterIds: number[] },
  setMeta: TaskProgressUpdater,
  _context: BackgroundTaskExecutionContext,
) => {
  setMeta(meta => ({
    ...meta,
    isRunning: true,
  }));

  const novel = await getNovelById(novelId);
  if (!novel) {
    throw new Error('Novel not found: ' + novelId);
  }

  const translateSettings =
    getMMKVObject<TranslateSettings>(TRANSLATE_SETTINGS) ??
    initialTranslateSettings;
  if (!translateSettings.translateEnabled) {
    throw new Error('Translation is not enabled in settings.');
  }

  const plugin = getPlugin(novel.pluginId);

  // Build provider config
  const providerId = translateSettings.translateProvider ?? 'gtx';
  const apiKey = getProviderApiKey(providerId);
  const extra: Record<string, string> = {};
  if (providerId === 'deepl') {
    extra.plan = translateSettings.deeplPlan ?? 'free';
  } else if (providerId === 'microsoft' && translateSettings.microsoftRegion) {
    extra.region = translateSettings.microsoftRegion;
  }
  const providerConfig: TranslateProviderConfig = { providerId, apiKey, extra };

  // GTX (free) needs sequential processing to avoid rate-limiting.
  // Paid providers can handle moderate concurrency.
  const isFreeTier = providerId === 'gtx';
  chapterTranslationSemaphore.setMax(isFreeTier ? 1 : 4);

  let completedCount = 0;
  const total = chapterIds.length;
  const failures: string[] = [];

  const updateProgress = (chapterName?: string) => {
    completedCount++;
    setMeta(meta => ({
      ...meta,
      progress: completedCount / total,
      progressText:
        getString('notifications.TRANSLATE_NOVEL_PROGRESS', {
          current: completedCount,
          total,
        }) + (chapterName ? ` · ${chapterName}` : ''),
    }));
  };

  await Promise.allSettled(
    chapterIds.map(async chapterId => {
      const chapter = await getChapter(chapterId);
      if (!chapter) {
        updateProgress();
        return;
      }

      // Check if the translation is already cached
      const cached = await getCachedTranslation(
        chapter.id,
        translateSettings.translateTargetLanguage,
      );

      if (cached) {
        updateProgress(chapter.name);
        return;
      }

      const release = await chapterTranslationSemaphore.lock();
      try {
        // Load chapter text
        let chapterText = '';
        if (novel.pluginId === 'local') {
          const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
          if (await NativeFile.exists(filePath)) {
            chapterText = await NativeFile.readFile(filePath);
          }
        } else {
          if (!chapter.isDownloaded) {
            updateProgress(chapter.name);
            release();
            return;
          }
          const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
          if (await NativeFile.exists(filePath)) {
            chapterText = await NativeFile.readFile(filePath);
          } else if (plugin) {
            chapterText = await plugin.parseChapter(chapter.path);
          }
        }

        if (!chapterText || chapterText.length === 0) {
          updateProgress(chapter.name);
          release();
          return;
        }
        let success = false;
        let lastError = null;

        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const translatedHtml = await translateHtml(
              chapterText,
              translateSettings.translateTargetLanguage,
              providerConfig,
            );

            await saveTranslationToCache(
              chapter.id,
              translateSettings.translateTargetLanguage,
              translatedHtml,
            );
            success = true;
            break;
          } catch (err) {
            lastError = err;
            if (attempt < 3) {
              await new Promise(res => setTimeout(res, 1000 * attempt));
            }
          }
        }

        if (!success) {
          throw lastError;
        }
      } catch (err) {
        // Log failure but continue translating remaining chapters
        failures.push(
          `${chapter.name}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      } finally {
        release();
        updateProgress(chapter.name);
      }
    }),
  );

  // Always reset the semaphore so no stale locks block future tasks
  chapterTranslationSemaphore.reset();

  const completionText =
    failures.length > 0
      ? `${completedCount - failures.length}/${total} translated, ${
          failures.length
        } failed`
      : undefined;

  setMeta(meta => ({
    ...meta,
    progress: 1,
    progressText: getString('notifications.TRANSLATE_NOVEL_COMPLETE'),
    completionText,
    isRunning: false,
  }));
};
