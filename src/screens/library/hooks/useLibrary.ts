import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';

import {
  getCategoriesFromDb,
  getCategoriesQuery,
  hasUserCategories,
} from '@database/queries/CategoryQueries';
import {
  getLibraryNovelKeysFromDb,
  getLibraryNovelKeysQuery,
  getLibraryNovelsFromDb,
  getLibraryNovelsQuery,
} from '@database/queries/LibraryQueries';
import { useLiveQuery } from '@database/manager/liveQuery';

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
  getDownloadProgressKey,
  QueuedBackgroundTask,
} from '@services/backgroundTasks';
import { useBackgroundTasks } from '@hooks/persisted/useBackgroundTasks';

const RESTORE_TASK_NAMES: (string | undefined)[] = [
  'LOCAL_RESTORE',
  'DRIVE_RESTORE',
  'SELF_HOST_RESTORE',
  'WEBDAV_RESTORE',
  'S3_RESTORE',
];

const countRestoreTasks = (tasks: QueuedBackgroundTask[]) =>
  tasks.filter(t =>
    RESTORE_TASK_NAMES.includes(
      // Entries persisted before tasks were wrapped in queue metadata.
      t?.task?.name || (t as unknown as BackgroundTask)?.name,
    ),
  ).length;

// type Library = Category & { novels: LibraryNovelInfo[] };
export type ExtendedCategory = Category & {
  novelIds: number[];
  pinnedNovelIds: number[];
};
type CategoryRowWithNovelIds = Awaited<
  ReturnType<typeof getCategoriesFromDb>
>[number];

const toExtendedCategories = (
  rows: CategoryRowWithNovelIds[],
): ExtendedCategory[] => {
  const categories = rows.map((c, i) => ({
    ...c,
    sort: c.sort ?? i,
    novelIds: (c.novelIds ?? '').split(',').map(Number),
    pinnedNovelIds: (c.pinnedNovelIds ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number),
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
  isLoading: boolean;
  error?: unknown;
  setCategories: React.Dispatch<React.SetStateAction<ExtendedCategory[]>>;
  refreshCategories: () => Promise<void>;
  setLibrary: React.Dispatch<React.SetStateAction<NovelInfo[]>>;
  novelInLibrary: (pluginId: string, novelPath: string) => boolean;
  switchNovelToLibrary: (
    novelPath: string,
    pluginId: string,
  ) => Promise<boolean>;
  pendingLibraryAddition?: PendingLibraryAddition;
  cancelPendingLibraryAddition: () => void;
  confirmPendingLibraryAddition: (categoryIds: number[]) => Promise<void>;
  refetchLibrary: () => Promise<void>;
  setLibrarySearchText: (text: string) => void;
};

type UseLibraryOptions = {
  /**
   * Re-run the library query on every write to the Novel table. Only worth it
   * while the library is on screen: with a large library each re-run is costly
   * and delays the write that caused it.
   */
  liveUpdates?: boolean;
};

export const useLibrary = ({
  liveUpdates = true,
}: UseLibraryOptions = {}): UseLibraryReturnType => {
  const {
    filters,
    includedGenres,
    excludedGenres,
    sortOrder = LibrarySortOrder.DateAdded_DESC,
    downloadedOnlyMode = false,
    promptForCategoryOnAdd = false,
  } = useLibrarySettings();

  const [unfilteredLibrary, setLibrary] = useState<NovelInfo[]>([]);
  // Genres are matched here rather than in SQL: each is a name inside a
  // comma-separated column whose spelling and spacing vary by source.
  const library = useMemo(
    () =>
      filterNovelsByGenres(unfilteredLibrary, {
        included: includedGenres,
        excluded: excludedGenres,
      }),
    [excludedGenres, includedGenres, unfilteredLibrary],
  );
  const [categories, setCategories] = useState<ExtendedCategory[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [searchText, setSearchText] = useState('');
  const hasLoadedRef = useRef(false);
  const hasErrorRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const pendingLibraryAdditionRef = useRef<
    | {
        novelPath: string;
        pluginId: string;
        resolve: (completed: boolean) => void;
      }
    | undefined
  >(undefined);
  const [pendingLibraryAddition, setPendingLibraryAddition] =
    useState<PendingLibraryAddition>();

  const libraryQuery = useMemo(
    () =>
      getLibraryNovelsQuery(sortOrder, filters, searchText, downloadedOnlyMode),
    [downloadedOnlyMode, filters, searchText, sortOrder],
  );
  // getLibrary loads the first result, so don't block the first render on it.
  useLiveQuery(libraryQuery, [{ table: 'Novel' }], setLibrary, {
    enabled: liveUpdates,
    initialSync: false,
  });

  const categoriesQuery = useMemo(() => getCategoriesQuery(), []);
  const categoriesVersion = useRef(0);
  useLiveQuery(
    categoriesQuery,
    [{ table: 'Category' }, { table: 'NovelCategory' }],
    rows => {
      categoriesVersion.current += 1;
      setCategories(toExtendedCategories(rows));
    },
  );

  const [libraryKeys, setLibraryKeys] = useState<
    Pick<NovelInfo, 'pluginId' | 'path'>[]
  >([]);
  const libraryKeysQuery = useMemo(() => getLibraryNovelKeysQuery(), []);
  useLiveQuery(libraryKeysQuery, [{ table: 'Novel' }], setLibraryKeys, {
    initialSync: false,
  });

  const refreshCategories = useCallback(async () => {
    const version = categoriesVersion.current;
    const rows = await getCategoriesFromDb();
    // A live update that landed meanwhile is newer than this read.
    if (version === categoriesVersion.current) {
      setCategories(toExtendedCategories(rows));
    }
  }, []);

  const getLibrary = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    if (!hasLoadedRef.current || hasErrorRef.current || searchText) {
      setIsLoading(true);
    }
    hasErrorRef.current = false;
    setError(undefined);

    try {
      const [, novels, keys] = await Promise.all([
        refreshCategories(),
        getLibraryNovelsFromDb(
          sortOrder,
          filters,
          searchText,
          downloadedOnlyMode,
        ),
        getLibraryNovelKeysFromDb(),
      ]);

      if (requestId === loadRequestIdRef.current) {
        setLibrary(novels);
        setLibraryKeys(keys);
      }
    } catch (loadError) {
      if (requestId === loadRequestIdRef.current) {
        hasErrorRef.current = true;
        setError(loadError);
      }
    }

    // Not a `finally`: React Compiler skips any function containing one, which
    // left this hook's return value (the library context value) unmemoized.
    if (requestId === loadRequestIdRef.current) {
      hasLoadedRef.current = true;
      setIsLoading(false);
    }
  }, [downloadedOnlyMode, filters, refreshCategories, searchText, sortOrder]);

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

      // Important to get correct chapters count
      // Count is set by sql trigger
      await refreshCategories();
      const [novels, keys] = await Promise.all([
        getLibraryNovelsFromDb(
          sortOrder,
          filters,
          searchText,
          downloadedOnlyMode,
        ),
        getLibraryNovelKeysFromDb(),
      ]);

      setLibrary(novels);
      setLibraryKeys(keys);

      return result !== undefined;
    },
    [downloadedOnlyMode, filters, refreshCategories, searchText, sortOrder],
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

  useFocusEffect(
    useCallback(() => {
      void getLibrary();
    }, [getLibrary]),
  );

  // Writes made while live updates were paused were missed; catch up once.
  // Not on mount: the focus effect below already loads the library then.
  const wasLiveRef = useRef(liveUpdates);
  const missedUpdatesRef = useRef(false);
  useEffect(() => {
    if (!liveUpdates) {
      if (wasLiveRef.current) {
        missedUpdatesRef.current = true;
      }
    } else if (missedUpdatesRef.current) {
      missedUpdatesRef.current = false;
      void getLibrary();
    }
    wasLiveRef.current = liveUpdates;
  }, [getLibrary, liveUpdates]);

  const downloadProgressKey = useBackgroundTasks(getDownloadProgressKey);
  const previousDownloadProgressKeyRef = useRef(downloadProgressKey);
  const hadDownloadTasksRef = useRef(downloadProgressKey.length > 0);

  useEffect(() => {
    const hasDownloadTasks = downloadProgressKey.length > 0;
    const downloadsChanged = hasDownloadTasks
      ? hadDownloadTasksRef.current &&
        previousDownloadProgressKeyRef.current !== downloadProgressKey
      : hadDownloadTasksRef.current;
    hadDownloadTasksRef.current = hasDownloadTasks;
    previousDownloadProgressKeyRef.current = downloadProgressKey;

    // While paused, the reload on resume picks these changes up.
    if (downloadsChanged && liveUpdates) {
      void getLibrary();
    }
  }, [downloadProgressKey, getLibrary, liveUpdates]);

  const restoreTasksCount = useBackgroundTasks(countRestoreTasks);
  const prevRestoreTasksCountRef = useRef(restoreTasksCount);

  useEffect(() => {
    if (prevRestoreTasksCountRef.current > 0 && restoreTasksCount === 0) {
      getLibrary();
    }
    prevRestoreTasksCountRef.current = restoreTasksCount;
  }, [getLibrary, restoreTasksCount]);

  return {
    library,
    categories,
    isLoading,
    error,
    setLibrary,
    setCategories,
    refreshCategories,
    novelInLibrary,
    switchNovelToLibrary,
    pendingLibraryAddition,
    cancelPendingLibraryAddition,
    confirmPendingLibraryAddition,
    refetchLibrary: getLibrary,
    setLibrarySearchText: setSearchText,
  };
};

export const useLibraryNovels = () => {
  const { sortOrder = LibrarySortOrder.DateAdded_DESC } = useLibrarySettings();
  const query = useMemo(() => getLibraryNovelsQuery(sortOrder), [sortOrder]);
  const library = useLiveQuery(query, [{ table: 'Novel' }]);

  return { library };
};
