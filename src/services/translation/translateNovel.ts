/**
 * Bulk translation of a single novel, run as a background task (spec §6.3).
 *
 * Library-wide bulk translation is deliberately **not** offered: one tap would
 * fan out to thousands of chapters against a metered, user-paid API with no
 * natural stopping point. A novel is a bounded, visible unit of work.
 *
 * Structured like `downloadChapters`: sequential, checkpointed after every
 * chapter, and reporting per-chapter failures at the end rather than aborting
 * the run on the first one.
 */
import NativeFile from '@modules/native-file';
import { getString } from '@i18n/translations';
import { fetchChapter } from '@services/plugin/fetch';
import { PluginError } from '@plugins/types';
import {
  isEmptyChapterHtml,
  isUnknownPluginText,
} from '@screens/reader/utils/emptyChapter';
import { sanitizeChapterText } from '@screens/reader/utils/sanitizeChapterText';
import { NOVEL_STORAGE } from '@utils/Storages';
import { sleep } from '@utils/sleep';
import { getChapterDownloadCooldownMs } from '@hooks/persisted/useSettings';
import { getTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import type {
  BackgroundTaskExecutionContext,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';

import { languageLabel } from './languages';
import { configForOrigin, translationProblem } from './readiness';
import { hasTranslatedChapter } from './storage';
import { translateChapter } from './translateChapter';
import { parseTranslationCheckpoint } from './translationCheckpoint';
import {
  TranslationError,
  providerOrigin,
  type TranslationOrigin,
} from './types';

export type TranslateNovelChapter = {
  chapterId: number;
  chapterName: string;
  /** Plugin-relative path, used when the chapter is not downloaded. */
  chapterPath: string;
};

export type TranslateNovelData = {
  novelId: number;
  novelName: string;
  pluginId: string;
  /**
   * Fixed when the job is queued. Re-reading it on resume would let a
   * language change while the job is paused translate the remaining chapters
   * into a different language from the ones already skipped by the
   * checkpoint, and still report success.
   */
  targetLang: string;
  /**
   * Which engine to use, fixed when the job is queued for the same reason.
   * Absent on jobs queued before the choice existed; those use the provider
   * selected in settings.
   */
  origin?: TranslationOrigin;
  chapters: TranslateNovelChapter[];
};

/**
 * Reads a chapter the way the reader does: local file first, plugin as
 * fallback, then sanitize.
 *
 * Sanitizing here is not optional. The reader translates already-sanitized
 * HTML and renders cached translations directly, so a task that wrote raw
 * plugin HTML into the same cache would put unsanitized markup on screen.
 */
const loadChapterHtml = async (
  pluginId: string,
  novelId: number,
  novelName: string,
  chapter: TranslateNovelChapter,
  onFetch: () => void,
): Promise<string> => {
  const filePath = `${NOVEL_STORAGE}/${pluginId}/${novelId}/${chapter.chapterId}/index.html`;

  let raw: string;
  try {
    raw = await NativeFile.readFile(filePath);
  } catch {
    onFetch();
    raw = await fetchChapter(pluginId, chapter.chapterPath);
  }

  const html = sanitizeChapterText(
    pluginId,
    novelName,
    chapter.chapterName,
    raw,
  );
  // Translating the "couldn't be loaded" page would save it as the chapter.
  if (isEmptyChapterHtml(html)) {
    throw new Error(
      isUnknownPluginText(html) ? html : PluginError.EmptyContent,
    );
  }
  return html;
};

export const translateNovelChapters = async (
  {
    novelId,
    novelName,
    pluginId,
    targetLang,
    chapters,
    ...task
  }: TranslateNovelData,
  setMeta: TaskProgressUpdater,
  context: BackgroundTaskExecutionContext,
) => {
  if (!chapters.length) {
    return;
  }

  const settings = getTranslationSettings();
  const origin = task.origin ?? providerOrigin(settings.config.provider);
  const config = configForOrigin(settings, origin);
  if (!config) {
    throw new Error(getString('translateChapters.noOnlineProvider'));
  }
  // A model can be deleted while the job waits. Each chapter would then be
  // fetched from its source only to fail.
  if (origin === 'offline') {
    const problem = await translationProblem(origin, settings, targetLang);
    if (problem) {
      throw new TranslationError('config', problem);
    }
  }

  const checkpoint = parseTranslationCheckpoint(
    context.checkpoint,
    chapters.length,
  );
  const failures = [...checkpoint.failures];
  let { skipped } = checkpoint;

  for (let index = checkpoint.nextIndex; index < chapters.length; index++) {
    const chapter = chapters[index];
    let firstFailure: string | undefined;
    let fetched = false;
    let translated = false;
    /**
     * Same convention as `downloadChapters`: the first failure of a run is
     * surfaced as a warning notification immediately, rather than leaving the
     * user to find out only when a long job finishes. Failures restored from a
     * checkpoint count, so a resumed run does not notify again.
     */
    const recordFailure = (failure: string) => {
      if (failures.length === 0) {
        firstFailure = failure;
      }
      failures.push(failure);
    };

    setMeta(meta => ({
      ...meta,
      isRunning: true,
      progress: index / chapters.length,
      progressText: `${index + 1}/${chapters.length} · ${chapter.chapterName}`,
    }));

    try {
      const location = { pluginId, novelId, chapterId: chapter.chapterId };

      // Skip work already done. This makes a re-run after a partial failure
      // cheap, and means a novel translated in the reader isn't paid for
      // twice.
      if (!(await hasTranslatedChapter(location, targetLang, origin))) {
        const html = await loadChapterHtml(
          pluginId,
          novelId,
          novelName,
          chapter,
          () => {
            fetched = true;
          },
        );

        const result = await translateChapter(location, {
          html,
          config,
          targetLang,
          sourceLang: settings.sourceLang,
          chunkSize: settings.chunkSize,
          requestDelayMs: settings.requestDelayMs,
          requestTimeoutMs: settings.requestTimeoutMs,
          maxParallel: settings.maxParallelTranslations,
        });
        translated = true;

        if (result.inTargetLanguage) {
          skipped += 1;
        } else if (!result.complete && !result.empty) {
          recordFailure(
            `${chapter.chapterName}: ${result.failures.length}/${result.totalChunks} sections failed`,
          );
        }
      }
    } catch (error) {
      recordFailure(
        `${chapter.chapterName}: ${
          error instanceof TranslationError || error instanceof Error
            ? error.message
            : String(error)
        }`,
      );
    }

    await context.updateCheckpoint(
      JSON.stringify({ nextIndex: index + 1, failures, skipped }),
    );
    if (firstFailure !== undefined) {
      await context.postWarning(
        getString('notifications.chapterTranslationFailed', { novelName }),
        firstFailure,
      );
    }

    // The orchestrator paces chunks within a chapter but not across chapters,
    // and the source of a fetched chapter needs a pause as it does when
    // downloading.
    let pauseMs = 0;
    if (origin === 'online') {
      pauseMs = translated || fetched ? settings.requestDelayMs : 0;
    } else if (fetched) {
      pauseMs = getChapterDownloadCooldownMs();
    }
    if (pauseMs > 0 && index < chapters.length - 1) {
      await sleep(pauseMs);
    }
  }

  const skippedText = skipped
    ? getString('translation.bulkSkipped', {
        count: skipped,
        language: languageLabel(targetLang),
      })
    : undefined;

  setMeta(meta => ({
    ...meta,
    progress: 1,
    isRunning: false,
    ...(skippedText && {
      progressText: skippedText,
      completionText: skippedText,
    }),
  }));

  if (failures.length) {
    const report = `${getString('translation.bulkFailures', {
      failed: failures.length,
      total: chapters.length,
    })}: ${failures.join('; ')}`;
    throw new Error(
      skippedText ? `${report.replace(/\.$/, '')}. ${skippedText}` : report,
    );
  }
};
