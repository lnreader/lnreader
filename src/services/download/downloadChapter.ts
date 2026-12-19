import * as cheerio from 'cheerio';
import { NOVEL_STORAGE } from '@utils/Storages';
import { Plugin, PluginError } from '@plugins/types';
import { downloadFile } from '@plugins/helpers/fetch';
import { getPlugin } from '@plugins/pluginManager';
import { fetchPluginChapter } from '@services/plugin/fetch';
import { getString } from '@i18n/translations';
import { getChapter } from '@database/queries/ChapterQueries';
import { backgroundDelay as sleep } from '@utils/backgroundDelay';
import { GtxCooldownError } from '@services/translate/providers/gtxQueue';
import { getChapterDownloadCooldownMs } from '@hooks/persisted/useSettings';
import { getNovelById } from '@database/queries/NovelQueries';
import { dbManager } from '@database/db';
import { chapterSchema } from '@database/schema';
import type {
  BackgroundTaskExecutionContext,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import { eq } from 'drizzle-orm';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import { parseDownloadCheckpoint } from './downloadCheckpoint';
import {
  OfflineError,
  throwIfOffline,
} from '@services/backgroundTasks/connectivity';
import {
  TRANSLATE_SETTINGS,
  TranslateSettings,
  initialTranslateSettings,
} from '@hooks/persisted/useTranslateSettings';
import {
  findCachedTranslation,
  translationKey,
} from '@services/translate/translationCache';
import { translateForStorage } from '@services/translate/translateForStorage';

const createChapterFolder = async (
  path: string,
  data: {
    pluginId: string;
    novelId: number;
    chapterId: number;
  },
): Promise<string> => {
  const { pluginId, novelId, chapterId } = data;
  const chapterFolder = `${path}/${pluginId}/${novelId}/${chapterId}`;
  await NativeFile.mkdir(chapterFolder);
  const nomediaPath = chapterFolder + '/.nomedia';
  await NativeFile.writeFile(nomediaPath, ',');
  return chapterFolder;
};

const downloadFiles = async (
  html: string,
  plugin: Plugin,
  novelId: number,
  chapterId: number,
  signal: AbortSignal,
): Promise<void> => {
  const folder = await createChapterFolder(NOVEL_STORAGE, {
    pluginId: plugin.id,
    novelId,
    chapterId,
  });
  const loadedCheerio = cheerio.load(html);
  const imgs = loadedCheerio('img').toArray();
  for (let i = 0; i < imgs.length; i++) {
    checkRunning(signal);
    const elem = loadedCheerio(imgs[i]);
    const url = elem.attr('src');
    if (url) {
      const fileurl = `${folder}/${i}.b64.png`;
      try {
        const absoluteURL = new URL(url, plugin.site).href;
        await downloadFile(absoluteURL, fileurl, plugin.imageRequestInit);
        elem.attr('src', 'file://' + fileurl).removeAttr('srcset');
      } catch (e) {
        checkRunning(signal);
        await throwIfOffline();
        if (!elem.attr('alt')) elem.attr('alt', String(e));
      }
    }
  }
  checkRunning(signal);
  await NativeFile.writeFile(folder + '/index.html', loadedCheerio.html());
};

const downloadChapter = async (chapterId: number, signal: AbortSignal) => {
  const chapter = await getChapter(chapterId);
  if (!chapter) {
    throw new Error('Chapter not found with id: ' + chapterId);
  }
  if (chapter.isDownloaded) return 0;
  checkRunning(signal);
  const novel = await getNovelById(chapter.novelId);
  if (!novel) {
    throw new Error('Novel not found for chapter: ' + chapter.name);
  }
  const plugin = getPlugin(novel.pluginId);

  let chapterText = '';

  if (novel.pluginId === 'local') {
    const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapter.id}/index.html`;
    if (await NativeFile.exists(filePath)) {
      chapterText = await NativeFile.readFile(filePath);
    }
  } else {
    if (!plugin) {
      throw new Error(getString('downloadScreen.pluginNotFound'));
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        checkRunning(signal);
        chapterText = await fetchPluginChapter(plugin, chapter.path, signal);
        if (chapterText) break;
      } catch (e) {
        checkRunning(signal);
        // Rate limits are retried once by the batch, with its pause check and backoff.
        if (isRateLimitError(e)) throw e;
        await throwIfOffline();
        const networkError =
          e &&
          typeof e === 'object' &&
          'code' in e &&
          e.code === PluginError.NetworkError;
        if (attempt === 3 || !networkError) throw e;
        await sleep(1000 * attempt, signal);
      }
    }
    if (!chapterText) await throwIfOffline();
  }

  checkRunning(signal);
  if (chapterText && chapterText.length) {
    if (plugin) {
      await downloadFiles(chapterText, plugin, novel.id, chapter.id, signal);
    }

    await dbManager.write(async tx => {
      tx.update(chapterSchema)
        .set({ isDownloaded: true })
        .where(eq(chapterSchema.id, chapter.id))
        .run();
    });
  } else {
    throw new Error(getString('downloadScreen.chapterEmptyOrScrapeError'));
  }

  return getChapterDownloadCooldownMs();
};

function checkRunning(signal: AbortSignal) {
  if (signal.aborted) throw new Error('Download interrupted');
}

async function translateDownloadedChapter(
  chapterId: number,
  settings: TranslateSettings,
  signal: AbortSignal,
  onWait: (message: string) => void,
) {
  const chapter = await getChapter(chapterId);
  const novel = chapter && (await getNovelById(chapter.novelId));
  if (!chapter || !novel) throw new Error('Downloaded chapter unavailable');
  const key = translationKey(novel, chapterId, settings);
  if (await findCachedTranslation(key)) return;
  const path = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chapterId}/index.html`;
  const html = await NativeFile.readFile(path);
  checkRunning(signal);
  await translateForStorage(key, html, settings, signal, onWait);
}

const isRateLimitError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const { code, status } = error as { code?: unknown; status?: unknown };
  return code === PluginError.RateLimited || status === 429;
};

const formatErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const downloadChapters = async (
  {
    novelName,
    chapters,
    readAhead,
  }: {
    novelName: string;
    chapters: { chapterId: number; chapterName: string }[];
    readAhead?: boolean;
  },
  setMeta: TaskProgressUpdater,
  context: BackgroundTaskExecutionContext,
) => {
  if (!chapters.length) return;

  const checkpoint = parseDownloadCheckpoint(
    context.checkpoint,
    chapters.length,
  );
  const readSettings = () =>
    getMMKVObject<TranslateSettings>(TRANSLATE_SETTINGS) ??
    initialTranslateSettings;
  const settings = readSettings();
  if (
    readAhead &&
    !(settings.translateEnabled && settings.downloadNextTranslation)
  ) {
    return;
  }
  const total = chapters.length;
  const { failures } = checkpoint;
  let downloaded = checkpoint.nextIndex;
  let translated = checkpoint.translationIndex ?? downloaded;
  const skipped = new Set(checkpoint.skipped);
  const controller = new AbortController();
  const { signal } = controller;
  let wake: (() => void) | undefined;
  const interrupt = () => {
    controller.abort();
    wake?.();
  };
  if (context.signal?.aborted) interrupt();
  context.signal?.addEventListener('abort', interrupt, { once: true });

  // The two loops can finish simultaneously. Commit cursor snapshots in order
  // so an older write cannot undo the other loop's progress after a restart.
  let writes = Promise.resolve();
  const save = () => {
    const value = JSON.stringify({
      nextIndex: downloaded,
      failures,
      ...(settings.translateEnabled &&
        translated < downloaded && {
          translationIndex: translated,
          ...(skipped.size && { skipped: [...skipped] }),
        }),
    });
    writes = writes.then(() => {
      checkRunning(signal);
      return context.updateCheckpoint(value);
    });
    return writes;
  };
  const recordFailure = async (index: number, error: unknown) => {
    const message = `${chapters[index].chapterName}: ${formatErrorMessage(error)}`;
    failures.push(message);
    if (failures.length === 1) {
      await context.postWarning(
        getString('notifications.chapterDownloadFailed', { novelName }),
        message,
      );
    }
  };
  let waiting = '';
  const report = () => {
    checkRunning(signal);
    const current = chapters[downloaded];
    const source = current
      ? `${downloaded + 1}/${total} · ${current.chapterName}`
      : '';
    const translation =
      settings.translateEnabled && translated < downloaded
        ? waiting ||
          getString('notifications.TRANSLATE_NOVEL_PROGRESS', {
            current: translated + 1,
            total,
          })
        : '';
    setMeta(meta => ({
      ...meta,
      isRunning: true,
      downloadedCount: downloaded,
      progress: settings.translateEnabled
        ? (downloaded + translated) / (total * 2)
        : downloaded / total,
      progressText: [source, translation].filter(Boolean).join(' · '),
    }));
  };

  // Custom source delays can exceed both a single native wait and the
  // worker stall timeout. Keep the current progress alive while waiting.
  const waitForSource = async (ms: number) => {
    while (ms > 60_000) {
      await sleep(60_000, signal);
      ms -= 60_000;
      report();
    }
    await sleep(ms, signal);
  };

  const download = async () => {
    while (downloaded < total) {
      report();
      const chapter = chapters[downloaded];
      let cooldown = 0;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt === 1) {
          await waitForSource(
            Math.max(getChapterDownloadCooldownMs() * 2, 3500),
          );
          report();
        }
        try {
          cooldown = await downloadChapter(chapter.chapterId, signal);
          break;
        } catch (error) {
          checkRunning(signal);
          if (error instanceof OfflineError) throw error;
          if (attempt === 0 && isRateLimitError(error)) continue;
          if (settings.translateEnabled) skipped.add(downloaded);
          await recordFailure(downloaded, error);
          break;
        }
      }
      checkRunning(signal);
      downloaded++;
      await save();
      wake?.();
      // Translation can already use the stored chapter during the source delay.
      if (cooldown > 0) await waitForSource(cooldown);
    }
    if (settings.translateEnabled && translated < total) report();
  };

  // Only one chapter of HTML is in the translation worker at a time. A long
  // Google wait never holds up storing new originals or requires a RAM backlog.
  const translate = async () => {
    if (!settings.translateEnabled) return;
    while (translated < total) {
      checkRunning(signal);
      if (translated >= downloaded) {
        await new Promise<void>(resolve => {
          wake = resolve;
        });
        wake = undefined;
        continue;
      }
      if (!skipped.delete(translated)) {
        report();
        try {
          // Recheck before starting each chapter in a long batch so disabling
          // translation or changing the provider takes effect on the next one.
          const current = readSettings();
          if (
            current.translateEnabled &&
            (!readAhead || current.downloadNextTranslation)
          ) {
            await translateDownloadedChapter(
              chapters[translated].chapterId,
              current,
              signal,
              message => {
                waiting = message;
                report();
              },
            );
          }
        } catch (error) {
          checkRunning(signal);
          if (error instanceof OfflineError) throw error;
          await recordFailure(
            translated,
            `Translation failed: ${formatErrorMessage(error)}`,
          );
          // After exhausting Google's shared retry budget leave the rest for a
          // manual bulk retry. Originals continue and remain readable offline.
          if (error instanceof GtxCooldownError) {
            waiting = error.message;
            return;
          }
        }
      }
      checkRunning(signal);
      waiting = '';
      translated++;
      await save();
    }
  };

  try {
    await Promise.all([download(), translate()]);
    checkRunning(signal);
    setMeta(meta => ({
      ...meta,
      downloadedCount: downloaded,
      progress: 1,
      isRunning: false,
    }));
    if (failures.length) {
      const remaining =
        settings.translateEnabled && translated < total
          ? ` ${total - translated} translations unfinished.`
          : '';
      throw new Error(
        `${failures.length} of ${total} chapters failed: ${failures.join('; ')}${remaining}`,
      );
    }
  } finally {
    context.signal?.removeEventListener('abort', interrupt);
    interrupt();
  }
};
