import {
  getChapterStorageRefs,
  restoreMissingDownloadedChapters,
  setChaptersDownloaded,
} from '@database/queries/ChapterQueries';
import type { DownloadedChapter } from '@database/types';
import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import {
  moveDirectoryContents,
  rewriteDownloadedChapterUrls,
} from './fileSections';

type ChapterIdentity = Pick<
  DownloadedChapter,
  'pluginId' | 'novelPath' | 'path'
>;

const storageKey = (ref: ChapterIdentity) =>
  [ref.pluginId, ref.novelPath, ref.path].join('\u0000');

const chapterDirectory = (
  pluginId: string,
  novelId: number,
  chapterId: number,
) => `${NOVEL_STORAGE}/${pluginId}/${novelId}/${chapterId}`;

/**
 * Restore replaces chapter rows, so auto-increment ids can change even when
 * the user restores on the same device. Backup archives move the files they
 * contain through their own id mapping; this pass preserves downloads that
 * were present before the restore but absent from (or marked false in) the
 * backup. Matching uses source identity, never database-local ids.
 */
export const reconcileRestoredDownloadedFiles = async (
  previousChapters: DownloadedChapter[],
): Promise<{ preservedCount: number }> => {
  if (!previousChapters.length) {
    return { preservedCount: 0 };
  }

  await restoreMissingDownloadedChapters(previousChapters);

  const currentRefs = await getChapterStorageRefs();
  const currentByKey = new Map(
    currentRefs.map(ref => [storageKey(ref), ref] as const),
  );
  const downloadedChapterIds: number[] = [];

  for (const previousChapter of previousChapters) {
    const currentRef = currentByKey.get(storageKey(previousChapter));
    if (!currentRef || currentRef.isDownloaded) {
      continue;
    }

    const previousDirectory = chapterDirectory(
      previousChapter.pluginId,
      previousChapter.novelId,
      previousChapter.id,
    );
    const currentDirectory = chapterDirectory(
      currentRef.pluginId,
      currentRef.novelId,
      currentRef.chapterId,
    );
    const previousIndex = `${previousDirectory}/index.html`;
    const currentIndex = `${currentDirectory}/index.html`;

    try {
      if (!(await NativeFile.exists(currentIndex))) {
        if (!(await NativeFile.exists(previousIndex))) {
          continue;
        }
        await moveDirectoryContents(previousDirectory, currentDirectory);
      }

      const rewroteUrls = await rewriteDownloadedChapterUrls(
        currentDirectory,
        previousDirectory,
        currentDirectory,
      );

      if (!rewroteUrls || !(await NativeFile.exists(currentIndex))) {
        continue;
      }

      downloadedChapterIds.push(currentRef.chapterId);
    } catch {
      // A single unreadable chapter must not fail the rest of the restore.
    }
  }

  if (downloadedChapterIds.length) {
    await setChaptersDownloaded(downloadedChapterIds, true);
  }

  return { preservedCount: downloadedChapterIds.length };
};
