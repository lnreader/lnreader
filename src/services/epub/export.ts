import { findCachedTranslation } from '@services/translate/translationCache';
import { restoreChapterImages } from '@services/translate/chapterImages';
import {
  sanitizeTranslationHtml,
  translationAttributes,
} from '@utils/chapterHtml';
import { load } from 'cheerio';
import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';

import { getString } from '@i18n/translations';
import type {
  EpubExportData,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';

const sanitizeEpubFileName = (fileName: string) => {
  const withoutExtension = fileName.trim().replace(/\.epub$/i, '');
  return (
    withoutExtension
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
      .replace(/[. ]+$/g, '')
      .trim() || 'novel'
  );
};

const PROGRESS_UPDATE_INTERVAL_MS = 250;

// Resolve paths in the worker after queueing. Keep only one chapter of
// translation HTML in memory and never contact a translation provider.
async function resolveExportChapters(
  { chapters, translation, metadata }: EpubExportData,
  folder: string,
  onPreparing: (completed: number) => void,
) {
  if (!translation) return { chapters, metadata };
  const target = translationAttributes(translation.language);
  const result: EpubExportData['chapters'] = [];
  let hasTranslations = false;
  for (const chapter of chapters) {
    onPreparing(result.length);
    const cached = await findCachedTranslation({
      ...translation,
      novelId: Number(chapter.novelId),
      chapterId: Number(chapter.chapterId),
    });
    if (!cached) {
      result.push(chapter);
      continue;
    }
    const $ = load(sanitizeTranslationHtml(cached.html));
    const translated = $('.translated-text');
    if (!translated.text().trim()) {
      result.push(chapter);
      continue;
    }
    translated.attr({ ...target, 'xml:lang': target.lang });
    await restoreChapterImages(
      $,
      chapter.htmlPath,
      translation.pluginId === 'local',
      true,
    );
    if (translation.mode === 'translated') {
      $('.original-text').remove();
    } else if (metadata.language && metadata.language !== 'und') {
      const original = translationAttributes(metadata.language);
      $('.original-text:not([lang])').attr({
        lang: original.lang,
        'xml:lang': original.lang,
      });
      $('.original-text:not([dir])').attr('dir', original.dir);
    }
    // Native export needs file paths. Never edit the user's cached dual copy.
    if (!hasTranslations) await NativeFile.mkdir(folder);
    hasTranslations = true;
    const htmlPath = `${folder}/${result.length}.html`;
    await NativeFile.writeFile(htmlPath, $.xml($('body').contents()));
    result.push({ ...chapter, htmlPath });
  }
  return {
    chapters: result,
    metadata: hasTranslations
      ? { ...metadata, language: target.lang }
      : metadata,
  };
}

export const exportEpub = async (
  data: EpubExportData,
  updateProgress: TaskProgressUpdater,
) => {
  const { destinationUri, fileName } = data;
  const tempEpubPath = `${
    NativeFile.ExternalCachesDirectoryPath
  }/epub-export-${Date.now()}.epub`;
  const chapterFolder = tempEpubPath + '.chapters';
  let lastProgressUpdateAt = 0;

  try {
    updateProgress(meta => ({
      ...meta,
      isRunning: true,
      progress: 0,
      progressText: getString('novelScreen.epub.preparingExport'),
    }));

    const preparationShare = data.translation ? 0.25 : 0;
    const { chapters, metadata } = await resolveExportChapters(
      data,
      chapterFolder,
      completed => {
        const now = Date.now();
        if (
          !completed ||
          now - lastProgressUpdateAt < PROGRESS_UPDATE_INTERVAL_MS
        ) {
          return;
        }
        lastProgressUpdateAt = now;
        updateProgress(meta => ({
          ...meta,
          progress: (preparationShare * completed) / data.chapters.length,
          progressText:
            getString('novelScreen.epub.preparingExport') +
            ' ' +
            completed +
            '/' +
            data.chapters.length,
        }));
      },
    );
    const result = await epub.exportEpub(
      metadata,
      chapters,
      tempEpubPath,
      async (completedChapters, totalChapters, chapterTitle) => {
        const total = Math.max(1, Math.round(totalChapters));
        const completed = Math.min(
          total,
          Math.max(0, Math.round(completedChapters)),
        );
        const now = Date.now();
        if (
          completed < total &&
          now - lastProgressUpdateAt < PROGRESS_UPDATE_INTERVAL_MS
        ) {
          return;
        }
        lastProgressUpdateAt = now;

        updateProgress(meta => ({
          ...meta,
          progress:
            preparationShare + (completed / total) * (0.95 - preparationShare),
          progressText: getString('novelScreen.epub.exportingChapter', {
            current: completed,
            total,
            chapter: chapterTitle,
          }),
        }));
      },
    );

    updateProgress(meta => ({
      ...meta,
      progress: 0.95,
      progressText: getString('novelScreen.epub.savingExport'),
    }));

    const epubFileName = `${sanitizeEpubFileName(fileName)}.epub`;
    const copyResult = await NativeFile.copyFileToDirectory(
      result.outputPath,
      destinationUri,
      epubFileName,
      'application/epub+zip',
      true,
    );
    if (copyResult.size <= 0) {
      throw new Error('Exported EPUB is empty');
    }

    const completionText = getString('novelScreen.epub.exportSuccess', {
      chapters: result.chapterCount.toString(),
    });
    updateProgress(meta => ({
      ...meta,
      isRunning: false,
      progress: 1,
      progressText: completionText,
      completionText,
    }));
  } catch (error) {
    updateProgress(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    for (const path of data.translation
      ? [chapterFolder, tempEpubPath]
      : [tempEpubPath]) {
      try {
        if (await NativeFile.exists(path)) await NativeFile.unlink(path);
      } catch {
        // Export cleanup must not replace the original result or error.
      }
    }
  }
};
