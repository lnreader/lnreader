import { useCallback, useEffect, useRef, useState } from 'react';
import { NovelInfo } from '@database/types';
import { BackgroundTaskEnqueuer } from '@services/backgroundTasks';
import { updateNovel } from '@services/updates/LibraryUpdateQueries';
import {
  isNovelRecentlyRefreshed,
  markNovelRefreshed,
} from '@services/updates/novelRefreshCooldown';
import { LOCAL_PLUGIN_ID } from '@plugins/pluginManager';
import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';
import { useLibraryActions } from '@components/Context/LibraryContext';

interface UseNovelRefreshOptions {
  novel: NovelInfo | undefined;
  downloadNewChapters: boolean;
  refreshNovelMetadata: boolean;
  refreshNovelOnOpen?: boolean;
  downloadedOnlyMode?: boolean;
  enqueue: BackgroundTaskEnqueuer;
  reloadNovel: () => Promise<void>;
}

export const useNovelRefresh = ({
  novel,
  downloadNewChapters,
  refreshNovelMetadata,
  refreshNovelOnOpen = false,
  downloadedOnlyMode = false,
  enqueue,
  reloadNovel,
}: UseNovelRefreshOptions) => {
  const [updating, setUpdating] = useState(false);
  const { refetchLibrary } = useLibraryActions();
  const mountedRef = useRef(true);
  const inFlightRef = useRef<{
    novelId: number;
    promise: Promise<void>;
  } | null>(null);
  const autoRefreshedNovelIdRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const startUpdate = useCallback(
    (targetNovel: NovelInfo, manual: boolean): Promise<void> => {
      if (inFlightRef.current?.novelId === targetNovel.id) {
        return inFlightRef.current.promise;
      }
      const promise = updateNovel(
        targetNovel.pluginId,
        targetNovel.path,
        targetNovel.id,
        {
          downloadNewChapters,
          refreshNovelMetadata,
          enqueue,
          manual,
        },
      ).finally(() => {
        if (inFlightRef.current?.promise === promise) {
          inFlightRef.current = null;
        }
      });
      inFlightRef.current = { novelId: targetNovel.id, promise };
      return promise;
    },
    [downloadNewChapters, enqueue, refreshNovelMetadata],
  );

  useEffect(() => {
    if (
      !refreshNovelOnOpen ||
      downloadedOnlyMode ||
      !novel ||
      novel.isLocal ||
      novel.pluginId === LOCAL_PLUGIN_ID ||
      autoRefreshedNovelIdRef.current === novel.id
    ) {
      return;
    }

    autoRefreshedNovelIdRef.current = novel.id;

    if (isNovelRecentlyRefreshed(novel.pluginId, novel.path)) {
      return;
    }

    // Stamp before fetching so offline/blocked opens do not retry on every open.
    markNovelRefreshed(novel.pluginId, novel.path);

    const targetNovel = novel;
    void startUpdate(targetNovel, false)
      .then(async () => {
        if (!mountedRef.current) {
          return;
        }
        await Promise.all([
          reloadNovel(),
          targetNovel.inLibrary ? refetchLibrary() : Promise.resolve(),
        ]);
      })
      .catch(() => {});
  }, [
    downloadedOnlyMode,
    novel,
    refetchLibrary,
    refreshNovelOnOpen,
    reloadNovel,
    startUpdate,
  ]);

  const refresh = useCallback(async () => {
    if (!novel || updating) {
      return;
    }

    setUpdating(true);
    try {
      await startUpdate(novel, true);
      if (!mountedRef.current) {
        return;
      }
      await Promise.all([
        reloadNovel(),
        novel.inLibrary ? refetchLibrary() : Promise.resolve(),
      ]);
      if (mountedRef.current) {
        showToast(getString('novelScreen.updatedToast', { name: novel.name }));
      }
    } catch (error) {
      if (mountedRef.current) {
        showToast(
          `Failed updating: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    } finally {
      if (mountedRef.current) {
        setUpdating(false);
      }
    }
  }, [novel, refetchLibrary, reloadNovel, startUpdate, updating]);

  return { updating, refresh };
};
