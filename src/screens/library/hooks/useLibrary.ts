import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  getCategoriesQuery,
  hasUserCategories,
} from '@database/queries/CategoryQueries';
import {
  getLibraryNovelKeysQuery,
  getLibraryNovelsQuery,
} from '@database/queries/LibraryQueries';
import {
  useLiveQuery,
  useRefreshableLiveQuery,
} from '@database/manager/liveQuery';

import { Category, NovelInfo } from '@database/types';

import { useLibrarySettings } from '@hooks/persisted';
import { LibrarySortOrder } from '../constants/constants';
import { filterNovelsByGenres } from '../utils/genres';
import {
  getNovelByPath,
  switchNovelToLibraryQuery,
} from '@database/queries/NovelQueries';
import {
  BackgroundTask,
  QueuedBackgroundTask,
} from '@services/backgroundTasks';
import { useBackgroundTasks } from '@hooks/persisted/useBackgroundTasks';

const getActiveLibraryTasks = (tasks: QueuedBackgroundTask[]) => {
  const active: string[] = [];
  for (const entry of tasks) {
    if (
      entry.state === 'paused' ||
      !entry.id ||
      entry.id.startsWith('pending-')
    ) {
      continue;
    }
    const name = entry.task?.name ?? (entry as unknown as BackgroundTask).name;
    if (name === 'DOWNLOAD_CHAPTER' || name === 'UPDATE_LIBRARY') {
      active.push(`novels:${entry.id}`);
    } else if (
      name?.endsWith('_RESTORE') ||
      name === 'IMPORT_EPUB' ||
      name === 'MIGRATE_NOVEL'
    ) {
      active.push(`library:${entry.id}`);
    }
  }
  return active.join('|');
};

type LibraryKey = Pick<NovelInfo, 'pluginId' | 'path'>;
const sameLibraryKeys = (previous: LibraryKey[], next: LibraryKey[]) =>
  previous.length === next.length &&
  previous.every(
    ({ pluginId, path }, index) =>
      pluginId === next[index].pluginId && path === next[index].path,
  );

export type ExtendedCategory = Category & { novelIds: number[] };
type CategoryRowWithNovelIds = Awaited<
  ReturnType<ReturnType<typeof getCategoriesQuery>['all']>
>[number];

const toExtendedCategories = (
  rows: CategoryRowWithNovelIds[],
): ExtendedCategory[] => {
  const categories = rows.map((c, i) => ({
    ...c,
    sort: c.sort ?? i,
    novelIds: (c.novelIds ?? '').split(',').map(Number),
  }));

  return categories.filter(cat => {
    if (cat.id !== 1) {
      return true;
    }

    const hasCustomCategories = categories.length > 2;
    const hasNovels = cat.novelIds.length > 0 && cat.novelIds[0] !== 0;

    return !hasCustomCategories || hasNovels;
  });
};

export type PendingLibraryAddition = {
  initialCategoryIds: number[];
};
export type UseLibraryReturnType = {
  library: NovelInfo[];
  categories: ExtendedCategory[];
  error?: unknown;
  refreshCategories: () => Promise<void>;
  novelInLibrary: (pluginId: string, novelPath: string) => boolean;
  switchNovelToLibrary: (
    novelPath: string,
    pluginId: string,
  ) => Promise<boolean>;
  pendingLibraryAddition?: PendingLibraryAddition;
  cancelPendingLibraryAddition: () => void;
  confirmPendingLibraryAddition: (categoryIds: number[]) => Promise<void>;
  refetchLibrary: () => Promise<void>;
};

export const useLibrary = (
  settings: ReturnType<typeof useLibrarySettings>,
): UseLibraryReturnType => {
  const {
    filters,
    includedGenres,
    excludedGenres,
    sortOrder = LibrarySortOrder.DateAdded_DESC,
    downloadedOnlyMode = false,
    promptForCategoryOnAdd = false,
  } = settings;

  const libraryQuery = useMemo(
    () => getLibraryNovelsQuery({ sortOrder, filters, downloadedOnlyMode }),
    [downloadedOnlyMode, filters, sortOrder],
  );
  const categoriesQuery = useMemo(() => getCategoriesQuery(), []);
  const libraryKeysQuery = useMemo(() => getLibraryNovelKeysQuery(), []);

  const { data: unfilteredLibrary, refresh: refreshNovels } =
    useRefreshableLiveQuery(libraryQuery, [{ table: 'Novel' }]);
  const { data: categoryRows, refresh: refreshCategoryRows } =
    useRefreshableLiveQuery(categoriesQuery, [
      { table: 'Category' },
      { table: 'NovelCategory' },
    ]);
  const { data: libraryKeys, refresh: refreshKeys } = useRefreshableLiveQuery(
    libraryKeysQuery,
    [{ table: 'Novel' }],
    sameLibraryKeys,
  );

  const library = useMemo(
    () =>
      filterNovelsByGenres(normalizeLibraryNovels(unfilteredLibrary), {
        included: includedGenres,
        excluded: excludedGenres,
      }),
    [excludedGenres, includedGenres, unfilteredLibrary],
  );
  const categories = useMemo(
    () => toExtendedCategories(categoryRows),
    [categoryRows],
  );
  const [error, setError] = useState<unknown>();
  const refreshCategories = useCallback(
    async () => refreshCategoryRows(),
    [refreshCategoryRows],
  );
  const refreshLibraryData = useCallback(
    async (includeMembership: boolean) => {
      try {
        refreshNovels();
        if (includeMembership) {
          refreshCategoryRows();
          refreshKeys();
        }
        setError(undefined);
      } catch (loadError) {
        setError(loadError);
      }
    },
    [refreshNovels, refreshCategoryRows, refreshKeys],
  );
  const refetchLibrary = useCallback(
    () => refreshLibraryData(true),
    [refreshLibraryData],
  );

  const pendingLibraryAdditionRef = useRef<{
    novelPath: string;
    pluginId: string;
    resolve: (completed: boolean) => void;
  }>(undefined);
  const [pendingLibraryAddition, setPendingLibraryAddition] =
    useState<PendingLibraryAddition>();

  const libraryLookup = useMemo(() => {
    const set = new Set<string>();
    for (const novel of libraryKeys) {
      set.add(`${novel.pluginId}::${novel.path}`);
    }
    return set;
  }, [libraryKeys]);

  const novelInLibrary = useCallback(
    (pluginId: string, novelPath: string) =>
      libraryLookup.has(`${pluginId}::${novelPath}`),
    [libraryLookup],
  );

  const performLibrarySwitch = useCallback(
    async (novelPath: string, pluginId: string, categoryIds?: number[]) => {
      const result = await switchNovelToLibraryQuery(
        novelPath,
        pluginId,
        categoryIds,
      );

      return result !== undefined;
    },
    [],
  );

  const switchNovelToLibrary = useCallback(
    async (novelPath: string, pluginId: string) => {
      if (promptForCategoryOnAdd) {
        const novel = await getNovelByPath(novelPath, pluginId);
        if (!novel?.inLibrary) {
          // With only the built-in categories, every choice ends up in
          // Default (local novels also always get Local), so don't ask.
          if (!(await hasUserCategories())) {
            return performLibrarySwitch(novelPath, pluginId, []);
          }

          return new Promise<boolean>(resolve => {
            pendingLibraryAdditionRef.current?.resolve(false);
            pendingLibraryAdditionRef.current = {
              novelPath,
              pluginId,
              resolve,
            };
            setPendingLibraryAddition({
              initialCategoryIds: [],
            });
          });
        }
      }

      return performLibrarySwitch(novelPath, pluginId);
    },
    [performLibrarySwitch, promptForCategoryOnAdd],
  );

  const cancelPendingLibraryAddition = useCallback(() => {
    pendingLibraryAdditionRef.current?.resolve(false);
    pendingLibraryAdditionRef.current = undefined;
    setPendingLibraryAddition(undefined);
  }, []);

  const confirmPendingLibraryAddition = useCallback(
    async (categoryIds: number[]) => {
      const pendingAddition = pendingLibraryAdditionRef.current;
      if (!pendingAddition) return;

      pendingLibraryAdditionRef.current = undefined;
      setPendingLibraryAddition(undefined);

      try {
        const completed = await performLibrarySwitch(
          pendingAddition.novelPath,
          pendingAddition.pluginId,
          categoryIds,
        );
        pendingAddition.resolve(completed);
      } catch (librarySwitchError) {
        pendingAddition.resolve(false);
        throw librarySwitchError;
      }
    },
    [performLibrarySwitch],
  );

  useEffect(
    () => () => {
      pendingLibraryAdditionRef.current?.resolve(false);
    },
    [],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refetchLibrary();
    });
    return () => subscription.remove();
  }, [refetchLibrary]);

  const activeTaskIds = useBackgroundTasks(getActiveLibraryTasks);
  const previousTaskIds = useRef(activeTaskIds);
  useEffect(() => {
    const active = new Set(activeTaskIds.split('|'));
    const finished = previousTaskIds.current
      .split('|')
      .filter(id => id && !active.has(id));
    if (finished.length) {
      void refreshLibraryData(finished.some(id => id.startsWith('library:')));
    }
    previousTaskIds.current = activeTaskIds;
  }, [activeTaskIds, refreshLibraryData]);

  return {
    library,
    categories,
    error,
    refreshCategories,
    novelInLibrary,
    switchNovelToLibrary,
    pendingLibraryAddition,
    cancelPendingLibraryAddition,
    confirmPendingLibraryAddition,
    refetchLibrary,
  };
};

// Raw SQLite result rows represent booleans as integers.
const normalizeLibraryNovels = (novels: NovelInfo[]): NovelInfo[] =>
  novels.map(novel => ({
    ...novel,
    isLocal: novel.isLocal == null ? novel.isLocal : Boolean(novel.isLocal),
    inLibrary: Boolean(novel.inLibrary),
  }));

export const useLibraryNovels = (pluginId: string) => {
  const { sortOrder = LibrarySortOrder.DateAdded_DESC } = useLibrarySettings();
  const query = useMemo(
    () => getLibraryNovelsQuery({ sortOrder, pluginId }),
    [pluginId, sortOrder],
  );
  const rows = useLiveQuery(query, [{ table: 'Novel' }]);
  return useMemo(() => normalizeLibraryNovels(rows), [rows]);
};
