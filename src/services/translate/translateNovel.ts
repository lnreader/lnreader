import { NOVEL_STORAGE } from '@utils/Storages';
import { getPlugin } from '@plugins/pluginManager';
import { fetchPluginChapter } from '@services/plugin/fetch';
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
} from '@hooks/persisted/useTranslateSettings';
import { findCachedTranslation, translationKey } from './translationCache';
import { GtxCooldownError } from './providers/gtxQueue';
import { translateForStorage } from './translateForStorage';
import {
  OfflineError,
  throwIfOffline,
} from '@services/backgroundTasks/connectivity';

export const translateNovel = async (
  {
    novelId,
    chapterIds,
  }: { novelId: number; novelName: string; chapterIds: number[] },
  setMeta: TaskProgressUpdater,
  { signal }: BackgroundTaskExecutionContext,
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

  const total = chapterIds.length;
  let next = 0;
  let completed = 0;
  let failed = 0;
  let cached = 0;
  let skipped = 0;
  let firstFailure: string | undefined;

  const translateOne = async (chapterId: number) => {
    const chapter = await getChapter(chapterId);
    if (!chapter || chapter.novelId !== novelId) {
      throw new Error('Chapter unavailable');
    }
    // The menu requests downloaded chapters only, even when all IDs were selected.
    if (novel.pluginId !== 'local' && !chapter.isDownloaded) {
      skipped++;
      return;
    }
    const key = translationKey(novel, chapter.id, translateSettings);
    if (await findCachedTranslation(key)) {
      cached++;
      return;
    }

    const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
    let text: string;
    if (await NativeFile.exists(filePath)) {
      text = await NativeFile.readFile(filePath);
    } else if (novel.pluginId !== 'local' && plugin) {
      try {
        text = await fetchPluginChapter(plugin, chapter.path, signal);
      } catch (error) {
        if (!signal?.aborted) await throwIfOffline();
        throw error;
      }
    } else {
      throw new Error('Downloaded chapter unavailable');
    }
    await translateForStorage(key, text, translateSettings, signal, message => {
      setMeta(meta => ({ ...meta, progressText: message }));
    });
  };

  // Claim work only when a worker is ready. A long Google cooldown must never
  // exhaust a lock timeout for chapters which have not even started.
  const work = async () => {
    while (next < total) {
      if (signal?.aborted) throw new Error('Translation cancelled');
      const chapterId = chapterIds[next++];
      try {
        await translateOne(chapterId);
      } catch (error) {
        if (
          signal?.aborted ||
          error instanceof GtxCooldownError ||
          error instanceof OfflineError
        ) {
          throw error;
        }
        failed++;
        firstFailure ??= `#${chapterId} ${error instanceof Error ? error.message : String(error)}`;
      }
      completed++;
      setMeta(meta => ({
        ...meta,
        progress: completed / total,
        progressText: getString('notifications.TRANSLATE_NOVEL_PROGRESS', {
          current: completed,
          total,
        }),
      }));
    }
  };
  const workers =
    (translateSettings.translateProvider ?? 'gtx') === 'gtx' ? 1 : 4;
  await Promise.all(Array.from({ length: Math.min(workers, total) }, work));
  if (failed) {
    throw new Error(
      `${failed} of ${total} translations failed. ${firstFailure}`,
    );
  }

  const summary = getString('translation.summary', {
    translated: total - cached - skipped,
    cached,
    skipped,
  });
  setMeta(meta => ({
    ...meta,
    progress: 1,
    progressText: summary,
    completionText: summary,
    isRunning: false,
  }));
};
