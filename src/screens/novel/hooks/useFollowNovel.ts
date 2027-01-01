import { useCallback } from 'react';

import { getDownloadedChapterIds } from '@database/queries/ChapterQueries';
import { NovelInfo } from '@database/types';
import { UseBooleanReturnType } from '@hooks';
import { useNovelAction } from '@screens/novel/NovelContext';
import { showToast } from '@utils/showToast';

export const showNotAvailable = () => {
  showToast('Not available while loading');
};

interface UseFollowNovelParams {
  novel?: NovelInfo | (Omit<NovelInfo, 'id'> & { id: 'NO_ID' });
  isLoading: boolean;
  deleteDownloadSnackbar?: UseBooleanReturnType;
}

/**
 * Adds the open novel to the library or removes it, then offers to delete the
 * downloads a removed novel leaves behind.
 */
export const useFollowNovel = ({
  novel,
  isLoading,
  deleteDownloadSnackbar,
}: UseFollowNovelParams) => {
  const followNovel = useNovelAction('followNovel');

  return useCallback(async () => {
    if (isLoading) {
      showNotAvailable();
      return;
    }
    try {
      const wasInLibrary = novel?.inLibrary;
      await followNovel();
      // Only the first chapter batch is loaded, so ask the database.
      if (
        wasInLibrary &&
        !novel.isLocal &&
        novel.id !== 'NO_ID' &&
        (await getDownloadedChapterIds(novel.id)).length > 0
      ) {
        deleteDownloadSnackbar?.setTrue();
      } else {
        deleteDownloadSnackbar?.setFalse();
      }
    } catch (error) {
      showToast(
        'Failed updating: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }, [isLoading, followNovel, novel, deleteDownloadSnackbar]);
};
