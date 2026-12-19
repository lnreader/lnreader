import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useFocusEffect } from '@react-navigation/native';

import {
  getLibraryNovelKeysFromDb,
  getLibraryNovelsFromDb,
  getLibraryNovelsQuery,
} from '@database/queries/LibraryQueries';
import {
  getCategoriesFromDb,
  hasUserCategories,
} from '@database/queries/CategoryQueries';
import { NovelInfo } from '@database/types';
import { useLiveQuery } from '@database/manager/liveQuery';
import { useLibrarySettings } from '@hooks/persisted';
import {
  getNovelByPath,
  switchNovelToLibraryQuery,
} from '@database/queries/NovelQueries';
import { useLibrary } from '../useLibrary';

jest.mock('@hooks/persisted', () => ({
  useLibrarySettings: jest.fn(() => ({
    filters: {},
    sortOrder: 'name ASC',
    downloadedOnlyMode: false,
  })),
}));

jest.mock('@database/queries/LibraryQueries', () => ({
  getLibraryNovelsFromDb: jest.fn().mockResolvedValue([]),
  getLibraryNovelsQuery: jest.fn(() => ({ query: 'library' })),
  getLibraryNovelKeysFromDb: jest.fn().mockResolvedValue([]),
  getLibraryNovelKeysQuery: jest.fn(() => ({ query: 'keys' })),
}));

jest.mock('@database/queries/CategoryQueries', () => ({
  getCategoriesFromDb: jest.fn().mockResolvedValue([]),
  getCategoriesQuery: jest.fn(() => ({ query: 'categories' })),
  hasUserCategories: jest.fn().mockResolvedValue(true),
}));

jest.mock('@database/queries/NovelQueries', () => ({
  getNovelByPath: jest.fn(),
  switchNovelToLibraryQuery: jest.fn(),
}));

jest.mock('@database/manager/liveQuery', () => ({
  useLiveQuery: jest.fn(),
}));

jest.mock('@services/backgroundTasks', () => ({
  getDownloadProgressKey: jest.fn(() => ''),
}));

jest.mock('@hooks/persisted/useBackgroundTasks', () => ({
  useBackgroundTasks: (selector: (tasks: unknown[]) => unknown) => selector([]),
  useBackgroundTaskQueue: () => [],
}));

jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: jest.fn(),
    set: jest.fn(),
  }),
}));

const mockGetLibraryNovelsQuery = getLibraryNovelsQuery as jest.MockedFunction<
  typeof getLibraryNovelsQuery
>;
const mockUseLiveQuery = useLiveQuery as jest.MockedFunction<
  typeof useLiveQuery
>;
const mockGetLibraryNovelsFromDb =
  getLibraryNovelsFromDb as jest.MockedFunction<typeof getLibraryNovelsFromDb>;
const mockGetLibraryNovelKeysFromDb =
  getLibraryNovelKeysFromDb as jest.MockedFunction<
    typeof getLibraryNovelKeysFromDb
  >;
const mockHasUserCategories = hasUserCategories as jest.MockedFunction<
  typeof hasUserCategories
>;
const mockGetCategoriesFromDb = getCategoriesFromDb as jest.MockedFunction<
  typeof getCategoriesFromDb
>;
const mockUseFocusEffect = useFocusEffect as jest.MockedFunction<
  typeof useFocusEffect
>;
const mockUseLibrarySettings = useLibrarySettings as jest.MockedFunction<
  typeof useLibrarySettings
>;
const mockGetNovelByPath = getNovelByPath as jest.MockedFunction<
  typeof getNovelByPath
>;
const mockSwitchNovelToLibraryQuery =
  switchNovelToLibraryQuery as jest.MockedFunction<
    typeof switchNovelToLibraryQuery
  >;

const liveQueryTables: Record<string, string[]> = {
  library: ['Novel'],
  keys: ['Novel'],
  categories: ['Category', 'NovelCategory'],
};

const captureLiveQueries = () => {
  const callbacks: Record<string, (rows: unknown[]) => void> = {};
  mockUseLiveQuery.mockImplementation((query, fireOn, callback) => {
    const name = (query as unknown as { query: string }).query;
    expect(fireOn).toEqual(liveQueryTables[name].map(table => ({ table })));
    callbacks[name] = callback as (rows: unknown[]) => void;
    return [];
  });
  return callbacks;
};

describe('useLibrary', () => {
  beforeEach(() => {
    mockGetNovelByPath.mockClear();
    mockSwitchNovelToLibraryQuery.mockClear();
    mockGetLibraryNovelsFromDb.mockClear();
    mockUseLibrarySettings.mockReturnValue({
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
    } as ReturnType<typeof useLibrarySettings>);
    mockGetLibraryNovelsFromDb.mockResolvedValue([]);
    mockGetLibraryNovelKeysFromDb.mockResolvedValue([]);
    mockGetCategoriesFromDb.mockResolvedValue([]);
    mockHasUserCategories.mockResolvedValue(true);
    mockGetNovelByPath.mockReturnValue(undefined);
    mockSwitchNovelToLibraryQuery.mockResolvedValue({
      id: 1,
      inLibrary: true,
    } as NovelInfo);
  });

  it('updates the categories when the reactive category tables change', () => {
    const liveQueries = captureLiveQueries();
    const { result } = renderHook(useLibrary);

    act(() =>
      liveQueries.categories([
        { id: 1, name: 'Default', sort: 1, novelIds: null },
        { id: 2, name: 'Local', sort: 2, novelIds: null },
        { id: 3, name: 'Reading', sort: 3, novelIds: '7,9' },
      ]),
    );

    expect(result.current.categories.map(category => category.id)).toEqual([
      2, 3,
    ]);
    expect(result.current.categories[1].novelIds).toEqual([7, 9]);
  });

  it('parses pinned novel ids and turns an empty list into []', () => {
    const liveQueries = captureLiveQueries();
    const { result } = renderHook(useLibrary);

    act(() =>
      liveQueries.categories([
        { id: 2, name: 'Local', sort: 1, novelIds: '5', pinnedNovelIds: null },
        {
          id: 3,
          name: 'Reading',
          sort: 2,
          novelIds: '7,9',
          pinnedNovelIds: '9',
        },
        { id: 4, name: 'Empty', sort: 3, novelIds: null, pinnedNovelIds: '' },
      ]),
    );

    expect(result.current.categories.map(c => c.pinnedNovelIds)).toEqual([
      [],
      [9],
      [],
    ]);
  });

  it('keeps the default category when it holds novels', () => {
    const liveQueries = captureLiveQueries();
    const { result } = renderHook(useLibrary);

    act(() =>
      liveQueries.categories([
        { id: 1, name: 'Default', sort: 1, novelIds: '4' },
        { id: 3, name: 'Reading', sort: 2, novelIds: '7' },
      ]),
    );

    expect(result.current.categories.map(category => category.id)).toEqual([
      1, 3,
    ]);
  });

  it('ignores a manual category refresh that a live update overtook', async () => {
    let resolveRefresh: (rows: never[]) => void = () => undefined;
    mockGetCategoriesFromDb.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRefresh = resolve;
      }),
    );
    const liveQueries = captureLiveQueries();
    const { result } = renderHook(useLibrary);

    let refresh: Promise<void> = Promise.resolve();
    act(() => {
      refresh = result.current.refreshCategories();
    });
    act(() =>
      liveQueries.categories([
        { id: 3, name: 'Reading', sort: 1, novelIds: '7' },
        { id: 4, name: 'Later', sort: 2, novelIds: null },
      ]),
    );
    await act(async () => {
      resolveRefresh([]);
      await refresh;
    });

    expect(result.current.categories.map(category => category.id)).toEqual([
      3, 4,
    ]);
  });

  it('applies a manual category refresh when no live update overtook it', async () => {
    mockGetCategoriesFromDb.mockResolvedValueOnce([
      { id: 3, name: 'Reading', sort: 1, novelIds: '7' },
    ] as Awaited<ReturnType<typeof getCategoriesFromDb>>);
    const { result } = renderHook(useLibrary);

    await act(async () => {
      await result.current.refreshCategories();
    });

    expect(result.current.categories.map(category => category.id)).toEqual([3]);
  });

  it('updates the library when the reactive Novel query changes', () => {
    const liveQueries = captureLiveQueries();

    const { result } = renderHook(useLibrary);
    const updatedNovel = {
      id: 1,
      name: 'Updated novel',
      path: '/updated-novel',
      pluginId: 'test-plugin',
      chaptersDownloaded: 0,
    } as NovelInfo;

    act(() => liveQueries.library([updatedNovel]));

    expect(mockGetLibraryNovelsQuery).toHaveBeenCalledWith(
      'name ASC',
      {},
      '',
      false,
    );
    expect(result.current.library).toEqual([updatedNovel]);
  });

  describe('live updates', () => {
    const captureLiveQueryOptions = () => {
      const options: Record<string, unknown> = {};
      mockUseLiveQuery.mockImplementation(
        (query, _fireOn, _callback, queryOptions) => {
          options[(query as unknown as { query: string }).query] = queryOptions;
          return [];
        },
      );
      return options;
    };

    const renderLibrary = (liveUpdates: boolean) =>
      renderHook((props: { liveUpdates: boolean }) => useLibrary(props), {
        initialProps: { liveUpdates },
      });

    it('never reads the whole library synchronously', () => {
      const options = captureLiveQueryOptions();

      renderLibrary(true);

      expect(options.library).toEqual({ enabled: true, initialSync: false });
      expect(options.keys).toEqual({ initialSync: false });
    });

    it('stops watching the library while paused and reloads it once on resume', async () => {
      const options = captureLiveQueryOptions();
      const { rerender } = renderLibrary(true);

      rerender({ liveUpdates: false });

      expect(options.library).toEqual({ enabled: false, initialSync: false });
      expect(options.keys).toEqual({ initialSync: false });
      expect(mockGetLibraryNovelsFromDb).not.toHaveBeenCalled();

      rerender({ liveUpdates: true });

      await waitFor(() =>
        expect(mockGetLibraryNovelsFromDb).toHaveBeenCalledTimes(1),
      );
      expect(options.library).toEqual({ enabled: true, initialSync: false });

      rerender({ liveUpdates: true });
      expect(mockGetLibraryNovelsFromDb).toHaveBeenCalledTimes(1);
    });

    it('does not reload when it starts paused and was never live', () => {
      captureLiveQueryOptions();
      const { rerender } = renderLibrary(false);

      rerender({ liveUpdates: true });

      expect(mockGetLibraryNovelsFromDb).not.toHaveBeenCalled();
    });
  });

  it('passes the saved filters to the query and narrows the library by genre', () => {
    const filters = { downloaded: 'include', completed: 'exclude' } as const;
    mockUseLibrarySettings.mockReturnValue({
      filters,
      includedGenres: ['horror'],
      excludedGenres: ['harem'],
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
    } as unknown as ReturnType<typeof useLibrarySettings>);
    const liveQueries = captureLiveQueries();

    const { result } = renderHook(useLibrary);
    const novel = (id: number, genres: string | null) =>
      ({ id, name: `Novel ${id}`, genres }) as NovelInfo;

    act(() =>
      liveQueries.library([
        novel(1, 'Horror, Mystery'),
        novel(2, ' horror ,Harem'),
        novel(3, 'Psychological Horror'),
        novel(4, null),
      ]),
    );

    expect(mockGetLibraryNovelsQuery).toHaveBeenCalledWith(
      'name ASC',
      filters,
      '',
      false,
    );
    expect(result.current.library.map(n => n.id)).toEqual([1]);
  });

  it('keeps saved novels hidden by filters reading as in the library', async () => {
    mockUseLibrarySettings.mockReturnValue({
      filters: { completed: 'exclude' },
      excludedGenres: ['harem'],
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
    } as unknown as ReturnType<typeof useLibrarySettings>);
    const genreHidden = {
      id: 1,
      pluginId: 'test-plugin',
      path: '/genre-hidden',
      genres: 'Harem',
    } as NovelInfo;
    const statusHidden = { pluginId: 'test-plugin', path: '/status-hidden' };
    const saved = [genreHidden, statusHidden];
    const liveQueries = captureLiveQueries();
    mockGetLibraryNovelsFromDb.mockResolvedValue([genreHidden] as Awaited<
      ReturnType<typeof getLibraryNovelsFromDb>
    >);
    mockGetLibraryNovelKeysFromDb.mockResolvedValue(
      saved as Awaited<ReturnType<typeof getLibraryNovelKeysFromDb>>,
    );
    const { result } = renderHook(useLibrary);
    const inLibrary = () =>
      saved.map(n => result.current.novelInLibrary(n.pluginId, n.path));

    act(() => {
      liveQueries.library([genreHidden]);
      liveQueries.keys(saved);
    });

    expect(result.current.library).toEqual([]);
    expect(inLibrary()).toEqual([true, true]);

    act(() => liveQueries.keys([]));
    expect(inLibrary()).toEqual([false, false]);

    await act(() => result.current.refetchLibrary());

    expect(result.current.library).toEqual([]);
    expect(inLibrary()).toEqual([true, true]);
    expect(result.current.novelInLibrary('other-plugin', '/genre-hidden')).toBe(
      false,
    );
  });

  it('stops loading and exposes database errors', async () => {
    const databaseError = new Error('Failed to load categories');
    mockGetCategoriesFromDb.mockRejectedValueOnce(databaseError);
    mockUseFocusEffect.mockImplementationOnce(callback => {
      callback();
    });

    const { result } = renderHook(useLibrary);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBe(databaseError);
  });

  it('keeps the focus callback stable across renders', () => {
    const { rerender } = renderHook(useLibrary);
    const firstFocusCallback = mockUseFocusEffect.mock.calls.at(-1)?.[0];

    rerender(undefined);

    expect(mockUseFocusEffect.mock.calls.at(-1)?.[0]).toBe(firstFocusCallback);
  });

  it('waits for category selection before adding a novel', async () => {
    mockUseLibrarySettings.mockReturnValue({
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      defaultCategoryId: 3,
      promptForCategoryOnAdd: true,
    } as ReturnType<typeof useLibrarySettings>);
    const { result } = renderHook(useLibrary);

    let completion: Promise<boolean> | undefined;
    await act(async () => {
      completion = result.current.switchNovelToLibrary(
        '/test/novel',
        'test-plugin',
      );
    });

    expect(result.current.pendingLibraryAddition).toEqual({
      initialCategoryIds: [],
    });
    expect(mockSwitchNovelToLibraryQuery).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.confirmPendingLibraryAddition([4, 5]);
    });

    await expect(completion).resolves.toBe(true);
    expect(mockSwitchNovelToLibraryQuery).toHaveBeenCalledWith(
      '/test/novel',
      'test-plugin',
      [4, 5],
    );
    expect(result.current.pendingLibraryAddition).toBeUndefined();
  });

  it('only confirms a pending library addition once', async () => {
    mockUseLibrarySettings.mockReturnValue({
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as ReturnType<typeof useLibrarySettings>);
    const { result } = renderHook(useLibrary);

    let completion: Promise<boolean> | undefined;
    await act(async () => {
      completion = result.current.switchNovelToLibrary(
        '/test/novel',
        'test-plugin',
      );
    });

    await act(async () => {
      const firstConfirmation = result.current.confirmPendingLibraryAddition([
        4,
      ]);
      const repeatedConfirmation = result.current.confirmPendingLibraryAddition(
        [4],
      );
      await Promise.all([firstConfirmation, repeatedConfirmation]);
    });

    await expect(completion).resolves.toBe(true);
    expect(mockSwitchNovelToLibraryQuery).toHaveBeenCalledTimes(1);
  });

  it('does not add a novel when category selection is cancelled', async () => {
    mockUseLibrarySettings.mockReturnValue({
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as ReturnType<typeof useLibrarySettings>);
    const { result } = renderHook(useLibrary);

    let completion: Promise<boolean> | undefined;
    await act(async () => {
      completion = result.current.switchNovelToLibrary(
        '/test/novel',
        'test-plugin',
      );
    });
    act(result.current.cancelPendingLibraryAddition);

    await expect(completion).resolves.toBe(false);
    expect(mockSwitchNovelToLibraryQuery).not.toHaveBeenCalled();
  });

  it('adds to Default without asking when only built-in categories exist', async () => {
    mockUseLibrarySettings.mockReturnValue({
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as ReturnType<typeof useLibrarySettings>);
    mockHasUserCategories.mockResolvedValue(false);
    const { result } = renderHook(useLibrary);

    let completion: Promise<boolean> | undefined;
    await act(async () => {
      completion = result.current.switchNovelToLibrary(
        '/test/novel',
        'test-plugin',
      );
    });

    await expect(completion).resolves.toBe(true);
    expect(result.current.pendingLibraryAddition).toBeUndefined();
    expect(mockSwitchNovelToLibraryQuery).toHaveBeenCalledWith(
      '/test/novel',
      'test-plugin',
      [],
    );
  });
});
