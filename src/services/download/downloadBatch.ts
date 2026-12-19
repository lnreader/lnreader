import { PluginError } from '@plugins/types';
import { NOVEL_STORAGE } from '@utils/Storages';
import { getString } from '@i18n/translations';
import { getChapter } from '@database/queries/ChapterQueries';
import { backgroundDelay as sleep } from '@utils/backgroundDelay';
import { GtxCooldownError } from '@services/translate/providers/gtxQueue';
import { getChapterDownloadCooldownMs } from '@hooks/persisted/useSettings';
import { getNovelById } from '@database/queries/NovelQueries';
import type {
  BackgroundTaskExecutionContext,
  DownloadChapterTask,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import { parseDownloadCheckpoint } from './downloadCheckpoint';
import { OfflineError } from '@services/backgroundTasks/connectivity';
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

export function checkRunning(signal: AbortSignal) {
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

export const isRateLimitError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const { code, status } = error as { code?: unknown; status?: unknown };
  return code === PluginError.RateLimited || status === 429;
};

const formatErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const runDownloadBatch = async (
  { novelName, chapters, readAhead }: DownloadChapterTask['data'],
  setMeta: TaskProgressUpdater,
  context: BackgroundTaskExecutionContext,
  downloadChapter: (chapterId: number, signal: AbortSignal) => Promise<number>,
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
