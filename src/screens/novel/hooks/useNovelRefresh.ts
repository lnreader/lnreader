import { useCallback, useEffect, useRef, useState } from 'react';
import { NovelInfo } from '@database/types';
import { BackgroundTaskEnqueuer } from '@services/backgroundTasks';
import {
  updateNovel,
  type UpdateNovelOptions,
} from '@services/updates/LibraryUpdateQueries';
import { isNovelRecentlyRefreshed } from '@services/updates/novelRefreshCooldown';
import { withInteractiveSiteCheck } from '@plugins/helpers/challengeVerification';
import type { RefreshNovelOptions } from '@hooks/persisted/useNovel/store/novelStore.types';
import { LOCAL_PLUGIN_ID } from '@plugins/pluginManager';
import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';
import { useLibraryActions } from '@components/Context/LibraryContext';

interface UseNovelRefreshOptions {
  novel: NovelInfo | undefined;
  loading?: boolean;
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
}

const inFlightUpdates = new Map<number, InFlightUpdateEntry>();

export const useNovelRefresh = ({
  novel,
  loading = false,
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
  const autoRefreshedNovelIdRef = useRef<number | null>(null);
  const manualOwnedPromiseRef = useRef<Promise<void> | null>(null);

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
      const existing = inFlightUpdates.get(targetNovel.id);
      if (existing) {
        if (manual) {
          existing.options.manual = true;
          existing.options.skipSiteCheck = false;
        }
        return existing;
      }
      const updateOptions: UpdateNovelOptions = {
        downloadNewChapters,
        refreshNovelMetadata,
        enqueue,
        manual,
        skipSiteCheck: !manual,
      };
      const promise = updateNovel(
        targetNovel.pluginId,
        targetNovel.path,
        targetNovel.id,
        updateOptions,
      ).finally(() => {
        if (inFlightUpdates.get(targetNovel.id)?.promise === promise) {
          inFlightUpdates.delete(targetNovel.id);
        }
      });
      const entry: InFlightUpdateEntry = {
        novelId: targetNovel.id,
        promise,
        options: updateOptions,
      };
      inFlightUpdates.set(targetNovel.id, entry);
      return entry;
    },
    [downloadNewChapters, enqueue, refreshNovelMetadata],
  );

  useEffect(() => {
    if (
      !refreshNovelOnOpen ||
      downloadedOnlyMode ||
      loading ||
      !novel ||
      novel.isLocal ||
      novel.pluginId === LOCAL_PLUGIN_ID ||
      autoRefreshedNovelIdRef.current === novel.id
    ) {
      return;
    }

    autoRefreshedNovelIdRef.current = novel.id;

    const hasInFlight = inFlightUpdates.has(novel.id);
    if (!hasInFlight && isNovelRecentlyRefreshed(novel.pluginId, novel.path)) {
      return;
    }

    const targetNovel = novel;
    const entry = startUpdate(targetNovel, false);
    void entry.promise
      .then(async () => {
        if (manualOwnedPromiseRef.current === entry.promise) {
          return;
        }
        await reloadAfterUpdate(targetNovel, { silent: true });
      })
      .catch(() => {});
  }, [
    downloadedOnlyMode,
    loading,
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
    let ownedPromise: Promise<void> | null = null;
    try {
      await withInteractiveSiteCheck(novel.pluginId, () => {
        const entry = startUpdate(novel, true);
        ownedPromise = entry.promise;
        manualOwnedPromiseRef.current = entry.promise;
        return entry.promise;
      });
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
      if (manualOwnedPromiseRef.current === ownedPromise) {
        manualOwnedPromiseRef.current = null;
      }
      if (mountedRef.current) {
        setUpdating(false);
      }
    }
  }, [novel, reloadAfterUpdate, startUpdate, updating]);

  return { updating, refresh };
};
