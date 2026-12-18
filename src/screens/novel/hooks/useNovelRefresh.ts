import { useCallback, useEffect, useRef, useState } from 'react';
import { NovelInfo } from '@database/types';
import { BackgroundTaskEnqueuer } from '@services/backgroundTasks';
import {
  updateNovel,
  type UpdateNovelOptions,
} from '@services/updates/LibraryUpdateQueries';
import { isNovelRecentlyRefreshed } from '@services/updates/novelRefreshCooldown';
import type { RefreshNovelOptions } from '@hooks/persisted/useNovel/store/novelStore.types';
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
  reloadNovel: (options?: RefreshNovelOptions) => Promise<void>;
}

interface InFlightUpdateEntry {
  novelId: number;
  promise: Promise<void>;
  options: UpdateNovelOptions;
  upgradedToManual: boolean;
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
  const inFlightRef = useRef<InFlightUpdateEntry | null>(null);
  const autoRefreshedNovelIdRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reloadAfterUpdate = useCallback(
    async (targetNovel: NovelInfo, options?: RefreshNovelOptions) => {
      if (!mountedRef.current) {
        return;
      }
      await Promise.all([
        reloadNovel(options),
        targetNovel.inLibrary ? refetchLibrary() : Promise.resolve(),
      ]);
    },
    [refetchLibrary, reloadNovel],
  );

  const startUpdate = useCallback(
    (targetNovel: NovelInfo, manual: boolean): InFlightUpdateEntry => {
      if (inFlightRef.current?.novelId === targetNovel.id) {
        if (manual) {
          inFlightRef.current.options.manual = true;
          inFlightRef.current.upgradedToManual = true;
        }
        return inFlightRef.current;
      }
      const updateOptions: UpdateNovelOptions = {
        downloadNewChapters,
        refreshNovelMetadata,
        enqueue,
        manual,
      };
      const promise = updateNovel(
        targetNovel.pluginId,
        targetNovel.path,
        targetNovel.id,
        updateOptions,
      ).finally(() => {
        if (inFlightRef.current?.promise === promise) {
          inFlightRef.current = null;
        }
      });
      const entry: InFlightUpdateEntry = {
        novelId: targetNovel.id,
        promise,
        options: updateOptions,
        upgradedToManual: false,
      };
      inFlightRef.current = entry;
      return entry;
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

    const targetNovel = novel;
    const entry = startUpdate(targetNovel, false);
    void entry.promise
      .then(async () => {
        if (entry.upgradedToManual) {
          return;
        }
        await reloadAfterUpdate(targetNovel, { silent: true });
      })
      .catch(() => {});
  }, [
    downloadedOnlyMode,
    novel,
    refreshNovelOnOpen,
    reloadAfterUpdate,
    startUpdate,
  ]);

  const refresh = useCallback(async () => {
    if (!novel || updating) {
      return;
    }

    setUpdating(true);
    try {
      await startUpdate(novel, true).promise;
      await reloadAfterUpdate(novel);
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
  }, [novel, reloadAfterUpdate, startUpdate, updating]);

  return { updating, refresh };
};
