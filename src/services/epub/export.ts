import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';

import { getString } from '@i18n/translations';
import { applyGlossary } from '@services/glossary/glossary';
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

export const exportEpub = async (
  data: EpubExportData,
  updateProgress: TaskProgressUpdater,
) => {
  const { destinationUri, fileName, glossary, metadata } = data;
  let { chapters } = data;
  const tempEpubPath = `${
    NativeFile.ExternalCachesDirectoryPath
  }/epub-export-${Date.now()}.epub`;
  // Glossary-applied copies of the chapters; the originals stay untouched.
  const glossaryDir = `${
    NativeFile.ExternalCachesDirectoryPath
  }/epub-glossary-${Date.now()}`;
  const hasGlossary = Boolean(glossary && Object.keys(glossary).length);
  let lastProgressUpdateAt = 0;

  try {
    updateProgress(meta => ({
      ...meta,
      isRunning: true,
      progress: 0,
      progressText: getString('novelScreen.epub.preparingExport'),
    }));

    if (glossary && hasGlossary) {
      await NativeFile.mkdir(glossaryDir);
      // One chapter at a time: a long novel would otherwise hold every
      // chapter's text in memory at once.
      const copies = [];
      for (const chapter of chapters) {
        const htmlPath = `${glossaryDir}/${chapter.chapterId}.html`;
        const html = await NativeFile.readFile(chapter.htmlPath);
        await NativeFile.writeFile(htmlPath, applyGlossary(html, glossary));
        copies.push({ ...chapter, htmlPath });
      }
      chapters = copies;
    }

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
    // Export cleanup must not replace the original result or error, and one
    // failed removal must not leave the other file behind.
    const removeIfPresent = async (path: string) => {
      try {
        if (await NativeFile.exists(path)) {
          await NativeFile.unlink(path);
        }
      } catch {
        // Ignored, see above.
      }
    };
    await removeIfPresent(tempEpubPath);
    if (hasGlossary) {
      await removeIfPresent(glossaryDir);
    }
  }
};
