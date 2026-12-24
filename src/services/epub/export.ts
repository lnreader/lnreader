import NativeFile from '@modules/native-file';
import { epub, type EpubExportChapter } from '@modules/nitro-epub';

import { getString } from '@i18n/translations';
import { isTranslationFile } from '@services/translation/storage';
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

const isTranslated = ({ htmlPath }: EpubExportChapter) =>
  isTranslationFile(htmlPath.slice(htmlPath.lastIndexOf('/') + 1));

const translationCompletionText = async (
  chapters: EpubExportChapter[],
  exportedCount: number,
  leftOut: number,
) => {
  let exported = chapters;
  if (exportedCount < chapters.length) {
    // The exporter skips files deleted since the task was queued and reports
    // only how many it wrote, not which ones.
    const present = await Promise.all(
      chapters.map(({ htmlPath }) => NativeFile.exists(htmlPath)),
    );
    exported = chapters.filter((_, index) => present[index]);
  }
  const translated = exported.filter(isTranslated).length;
  const original = exported.length - translated;
  const missingFiles = chapters.length - exported.length;

  let text = getString('novelScreen.epub.exportSuccessTranslated', {
    translated,
  });
  if (leftOut > 0) {
    text = getString('novelScreen.epub.exportSuccessLeftOut', {
      translated,
      leftOut,
    });
  } else if (original > 0) {
    text = getString('novelScreen.epub.exportSuccessKept', {
      translated,
      original,
    });
  }
  return missingFiles > 0
    ? `${text} ${getString('novelScreen.epub.exportFilesMissing', {
        count: missingFiles,
      })}`
    : text;
};

const PROGRESS_UPDATE_INTERVAL_MS = 250;

export const exportEpub = async (
  data: EpubExportData,
  updateProgress: TaskProgressUpdater,
) => {
  const { chapters, destinationUri, fileName, metadata, translation } = data;
  const tempEpubPath = `${
    NativeFile.ExternalCachesDirectoryPath
  }/epub-export-${Date.now()}.epub`;
  let lastProgressUpdateAt = 0;

  try {
    updateProgress(meta => ({
      ...meta,
      isRunning: true,
      progress: 0,
      progressText: getString('novelScreen.epub.preparingExport'),
    }));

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
          progress: (completed / total) * 0.95,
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

    const completionText = translation
      ? await translationCompletionText(
          chapters,
          result.chapterCount,
          translation.leftOut,
        )
      : getString('novelScreen.epub.exportSuccess', {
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
    try {
      if (await NativeFile.exists(tempEpubPath)) {
        await NativeFile.unlink(tempEpubPath);
      }
    } catch {
      // Export cleanup must not replace the original result or error.
    }
  }
};
