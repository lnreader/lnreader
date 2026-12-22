import { useCallback, useEffect, useRef, useState } from 'react';
import { NovelInfo } from '@database/types';
import { BackgroundTaskEnqueuer } from '@services/backgroundTasks';
import { updateNovel } from '@services/updates/LibraryUpdateQueries';
import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';
import { useLibraryActions } from '@components/Context/LibraryContext';

interface UseNovelRefreshOptions {
  novel: NovelInfo | undefined;
  downloadNewChapters: boolean;
  refreshNovelMetadata: boolean;
  showPaginatedChaptersAsOneList?: boolean;
  enqueue: BackgroundTaskEnqueuer;
  reloadNovel: () => Promise<void>;
}

export const useNovelRefresh = ({
  novel,
  downloadNewChapters,
  refreshNovelMetadata,
  showPaginatedChaptersAsOneList = false,
  enqueue,
  reloadNovel,
}: UseNovelRefreshOptions) => {
  const [updating, setUpdating] = useState(false);
  const { refetchLibrary } = useLibraryActions();

  const refresh = useCallback(async () => {
    if (!novel || updating) {
      return;
    }

    setUpdating(true);
    try {
      await updateNovel(novel.pluginId, novel.path, novel.id, {
        downloadNewChapters,
        refreshNovelMetadata,
        fetchMissingPages: showPaginatedChaptersAsOneList,
        enqueue,
        manual: true,
      });
      await Promise.all([
        reloadNovel(),
        novel.inLibrary ? refetchLibrary() : Promise.resolve(),
      ]);
      showToast(getString('novelScreen.updatedToast', { name: novel.name }));
    } catch (error) {
      showToast(
        `Failed updating: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setUpdating(false);
    }
  }, [
    downloadNewChapters,
    enqueue,
    novel,
    refetchLibrary,
    refreshNovelMetadata,
    showPaginatedChaptersAsOneList,
    reloadNovel,
    updating,
  ]);

  const refreshedNovel = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      !showPaginatedChaptersAsOneList ||
      !novel ||
      (novel.totalPages ?? 0) < 2
    ) {
      refreshedNovel.current = undefined;
      return;
    }
    if (refreshedNovel.current !== novel.id && !updating) {
      refreshedNovel.current = novel.id;
      void refresh();
    }
  }, [novel, refresh, showPaginatedChaptersAsOneList, updating]);

  return { updating, refresh };
};
