import {
  getChapterStorageRefs,
  setChaptersDownloaded,
} from '@database/queries/ChapterQueries';
import type { ChapterStorageRef } from '@database/types';
import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import { moveDirectoryContents } from './fileSections';

const storageKey = (
  ref: Pick<ChapterStorageRef, 'pluginId' | 'novelPath' | 'path'>,
) => [ref.pluginId, ref.novelPath, ref.path].join('\u0000');

const chapterDirectory = (ref: ChapterStorageRef) =>
  `${NOVEL_STORAGE}/${ref.pluginId}/${ref.novelId}/${ref.chapterId}`;

/**
 * Restore replaces chapter rows, so auto-increment ids can change even when
 * the user restores on the same device. Backup archives move the files they
 * contain through their own id mapping; this pass rescues downloads that were
 * present before the restore but absent from (or marked false in) the backup.
 * Matching uses source identity, never the database-local ids.
 */
export const reconcileRestoredDownloadedFiles = async (
  previousRefs: ChapterStorageRef[],
): Promise<{ preservedCount: number }> => {
  if (!previousRefs.length) {
    return { preservedCount: 0 };
  }

  const currentRefs = await getChapterStorageRefs();
  const currentByKey = new Map(
    currentRefs.map(ref => [storageKey(ref), ref] as const),
  );
  const downloadedChapterIds: number[] = [];

  for (const previousRef of previousRefs) {
    const currentRef = currentByKey.get(storageKey(previousRef));
    if (!currentRef || currentRef.isDownloaded) {
      continue;
    }

    const previousDirectory = chapterDirectory(previousRef);
    const currentDirectory = chapterDirectory(currentRef);
    const previousIndex = `${previousDirectory}/index.html`;
    const currentIndex = `${currentDirectory}/index.html`;

    try {
      if (!(await NativeFile.exists(currentIndex))) {
        if (!(await NativeFile.exists(previousIndex))) {
          continue;
        }
        await moveDirectoryContents(previousDirectory, currentDirectory);
        if (!(await NativeFile.exists(currentIndex))) {
          continue;
        }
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
