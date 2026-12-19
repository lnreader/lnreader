import { act, renderHook } from '@testing-library/react-native';
import { db } from '@database/db';
import { getLibraryNovelsQuery } from '@database/queries/LibraryQueries';
import { hasUserCategories } from '@database/queries/CategoryQueries';
import { type NovelInfo } from '@database/types';
import type { useLibrarySettings } from '@hooks/persisted/useSettings';
import type { QueuedBackgroundTask } from '@services/backgroundTasks';
import {
  getNovelByPath,
  switchNovelToLibraryQuery,
} from '@database/queries/NovelQueries';
import { useLibrary } from '../useLibrary';

jest.mock('@database/db', () => ({
  db: { executeSync: jest.fn(), reactiveExecute: jest.fn() },
}));
jest.mock('@database/queries/LibraryQueries', () => ({
  getLibraryNovelsQuery: jest.fn(() => ({
    toSQL: () => ({ sql: 'library', params: [] }),
  })),
  getLibraryNovelKeysQuery: () => ({
    toSQL: () => ({ sql: 'keys', params: [] }),
  }),
}));
jest.mock('@database/queries/CategoryQueries', () => ({
  getCategoriesQuery: () => ({
    toSQL: () => ({ sql: 'categories', params: [] }),
  }),
  hasUserCategories: jest.fn(),
}));
jest.mock('@database/queries/NovelQueries', () => ({
  getNovelByPath: jest.fn(),
  switchNovelToLibraryQuery: jest.fn(),
}));
jest.mock('@hooks/persisted', () => ({}));
jest.mock('@hooks/persisted/useBackgroundTasks', () => ({
  useBackgroundTasks: (selector: (tasks: QueuedBackgroundTask[]) => unknown) =>
    selector(mockTasks),
}));

type Settings = ReturnType<typeof useLibrarySettings>;
let settings: Settings;
let mockTasks: QueuedBackgroundTask[];
const useTestLibrary = () => useLibrary(settings);
const mockHasUserCategories = jest.mocked(hasUserCategories);
const mockSwitchNovelToLibraryQuery = jest.mocked(switchNovelToLibraryQuery);
const executeSync = db.executeSync as jest.Mock;
const reactiveExecute = db.reactiveExecute as jest.Mock;

describe('useLibrary', () => {
  let publish: Record<string, (result: { rows: unknown[] }) => void>;

  beforeEach(() => {
    jest.clearAllMocks();
    publish = {};
    mockTasks = [];
    settings = { filters: {}, sortOrder: 'name ASC' } as Settings;
    executeSync.mockReturnValue({ rows: [] });
    reactiveExecute.mockImplementation(({ query, callback }) => {
      publish[query] = callback;
      return jest.fn();
    });
    mockHasUserCategories.mockResolvedValue(true);
    jest.mocked(getNovelByPath).mockReturnValue(undefined);
    mockSwitchNovelToLibraryQuery.mockResolvedValue({
      id: 1,
      inLibrary: true,
    } as NovelInfo);
  });

  it('reads each dataset once at mount and follows live category and novel updates', () => {
    const { result } = renderHook(useTestLibrary);
    expect(executeSync.mock.calls.map(([query]) => query)).toEqual([
      'library',
      'categories',
      'keys',
    ]);
    expect(reactiveExecute.mock.calls[1][0].fireOn).toEqual([
      { table: 'Category' },
      { table: 'NovelCategory' },
    ]);

    act(() => {
      publish.categories({
        rows: [
          { id: 1, name: 'Default', sort: 1, novelIds: '7' },
          { id: 2, name: 'Local', sort: 2, novelIds: null },
          { id: 3, name: 'Reading', sort: 3, novelIds: '9' },
        ],
      });
      publish.library({ rows: [{ id: 7, isLocal: 0, inLibrary: 1 }] });
    });
    expect(result.current.categories.map(category => category.id)).toEqual([
      1, 2, 3,
    ]);
    expect(result.current.categories[2].novelIds).toEqual([9]);
    expect(result.current.library).toEqual([
      { id: 7, isLocal: false, inLibrary: true },
    ]);
    expect(executeSync).toHaveBeenCalledTimes(3);
  });

  it('passes the saved filters and keeps membership independent of displayed genres', () => {
    settings = {
      ...settings,
      filters: { downloaded: 'include' },
      includedGenres: ['fantasy'],
    };
    const { result } = renderHook(useTestLibrary);
    const hidden = { pluginId: 'source', path: '/hidden', genres: 'Romance' };
    const visible = { pluginId: 'source', path: '/visible', genres: 'Fantasy' };
    expect(getLibraryNovelsQuery).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { downloaded: 'include' } }),
    );
    act(() => {
      publish.library({ rows: [hidden, visible] });
      publish.keys({ rows: [hidden, visible] });
    });
    expect(result.current.library.map(novel => novel.path)).toEqual([
      '/visible',
    ]);
    expect(result.current.novelInLibrary('source', '/hidden')).toBe(true);

    const membership = result.current.novelInLibrary;
    act(() => publish.keys({ rows: [{ ...hidden }, { ...visible }] }));
    expect(result.current.novelInLibrary).toBe(membership);
  });

  it.each(['DOWNLOAD_CHAPTER', 'IMPORT_EPUB', 'LOCAL_RESTORE'] as const)(
    'reconciles after %s leaves the queue without reading during progress',
    name => {
      const task = {
        id: 'job-1',
        task: { name },
        state: 'running',
        meta: { progress: 0 },
      } as QueuedBackgroundTask;
      mockTasks = [task];
      const { rerender } = renderHook(useTestLibrary);
      executeSync.mockClear();

      mockTasks = [{ ...task, meta: { ...task.meta, progress: 0.5 } }];
      rerender(undefined);
      expect(executeSync).not.toHaveBeenCalled();

      mockTasks = [];
      rerender(undefined);
      expect(executeSync.mock.calls.map(([query]) => query)).toEqual(
        name === 'DOWNLOAD_CHAPTER'
          ? ['library']
          : ['library', 'categories', 'keys'],
      );
    },
  );

  it('refetches after a manual retry without re-creating live subscriptions', async () => {
    const { result } = renderHook(useTestLibrary);
    executeSync.mockImplementationOnce(() => {
      throw new Error('Read failed');
    });
    await act(async () => result.current.refetchLibrary());
    expect(result.current.error).toEqual(new Error('Read failed'));

    await act(async () => result.current.refetchLibrary());
    expect(result.current.error).toBeUndefined();
    expect(reactiveExecute).toHaveBeenCalledTimes(3);
  });

  it('waits for category selection before adding a novel', async () => {
    settings = {
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      defaultCategoryId: 3,
      promptForCategoryOnAdd: true,
    } as Settings;
    const { result } = renderHook(useTestLibrary);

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
    settings = {
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as Settings;
    const { result } = renderHook(useTestLibrary);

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
    settings = {
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as Settings;
    const { result } = renderHook(useTestLibrary);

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
    settings = {
      filters: {},
      sortOrder: 'name ASC',
      downloadedOnlyMode: false,
      promptForCategoryOnAdd: true,
    } as Settings;
    mockHasUserCategories.mockResolvedValue(false);
    const { result } = renderHook(useTestLibrary);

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
