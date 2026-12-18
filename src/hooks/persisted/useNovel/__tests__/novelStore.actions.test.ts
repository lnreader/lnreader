import { ChapterInfo, NovelInfo } from '@database/types';
import { createNovelStoreActions } from '../store/novelStore.actions';
import {
  NovelStoreDependencies,
  NovelStoreState,
  SetState,
} from '../store/novelStore.types';

const novel: NovelInfo = {
  id: 1,
  pluginId: 'test-plugin',
  path: '/novel/test',
  name: 'Test novel',
  inLibrary: false,
  totalPages: 2,
};

const chapter = (id: number): ChapterInfo =>
  ({
    id,
    novelId: novel.id,
    name: `Chapter ${id}`,
    path: `/chapter/${id}`,
    chapterNumber: id,
    unread: true,
    isDownloaded: false,
    bookmark: false,
    progress: 0,
    page: String(id),
  }) as ChapterInfo;

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
};

describe('novelStore actions', () => {
  it('ignores stale chapter responses and keeps fetching active', async () => {
    const first = deferred<{
      chapters: ChapterInfo[];
      batchInformation: { batch: number; total: number };
      firstUnreadChapter: ChapterInfo | undefined;
    }>();
    const second = deferred<{
      chapters: ChapterInfo[];
      batchInformation: { batch: number; total: number };
      firstUnreadChapter: ChapterInfo | undefined;
    }>();
    const getChaptersForPage = jest
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    let requestVersion = 0;

    let state = {
      novel,
      novelPath: novel.path,
      pluginId: novel.pluginId,
      pages: ['1', '2'],
      pageIndex: 0,
      novelSettings: {
        sort: 'positionAsc',
        filter: [],
        showChapterTitles: true,
      },
      fetching: false,
      chapters: [],
    } as unknown as NovelStoreState;

    const set: SetState = partial => {
      const update = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...update };
    };
    const deps = {
      bootstrapService: { getChaptersForPage },
      chapterRequestCoordinator: {
        current: jest.fn(() => requestVersion),
        invalidate: jest.fn(() => ++requestVersion),
      },
      transformChapters: (chapters: ChapterInfo[]) => chapters,
    } as unknown as NovelStoreDependencies;
    const actions = createNovelStoreActions({
      set,
      get: () => state,
      deps,
      defaultChapterSort: 'positionAsc',
    });
    state = {
      ...state,
      actions: actions as NovelStoreState['actions'],
    };

    const firstRequest = actions.getChapters();
    actions.setPageIndex(1);
    const secondRequest = actions.getChapters();

    first.resolve({
      chapters: [chapter(1)],
      batchInformation: { batch: 0, total: 0 },
      firstUnreadChapter: chapter(1),
    });
    await firstRequest;

    expect(state.fetching).toBe(true);
    expect(state.chapters).toEqual([]);

    second.resolve({
      chapters: [chapter(2)],
      batchInformation: { batch: 0, total: 0 },
      firstUnreadChapter: chapter(2),
    });
    await secondRequest;

    expect(state.fetching).toBe(false);
    expect(state.chapters.map(item => item.id)).toEqual([2]);
  });

  it('supports silent refreshNovel without toggling loading or fetching and preserves loadedBatch', async () => {
    const bootstrapDeferred = deferred<{
      ok: true;
      novel: NovelInfo;
      pages: string[];
      pageIndex: number;
      chapters: ChapterInfo[];
      batchInformation: { batch: number; total: number; totalChapters: number };
      firstUnreadChapter: ChapterInfo | undefined;
      scanlators: string[];
      lastReadChanged: boolean;
    }>();
    const bootstrapNovelAsync = jest
      .fn()
      .mockReturnValue(bootstrapDeferred.promise);
    let requestVersion = 0;

    let state = {
      novel,
      novelPath: novel.path,
      pluginId: novel.pluginId,
      pages: ['1'],
      pageIndex: 0,
      novelSettings: {
        sort: 'positionAsc',
        filter: [],
        showChapterTitles: true,
      },
      loading: false,
      fetching: false,
      chapters: [chapter(1)],
      batchInformation: { batch: 2, total: 3, totalChapters: 3500 },
      scanlators: [],
    } as unknown as NovelStoreState;

    const observedFlags: { loading: boolean; fetching: boolean }[] = [];
    const set: SetState = partial => {
      const update = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...update };
      observedFlags.push({ loading: state.loading, fetching: state.fetching });
    };
    const deps = {
      bootstrapService: { bootstrapNovelAsync },
      chapterRequestCoordinator: {
        current: jest.fn(() => requestVersion),
        invalidate: jest.fn(() => ++requestVersion),
      },
      transformChapters: (chapters: ChapterInfo[]) => chapters,
    } as unknown as NovelStoreDependencies;
    const actions = createNovelStoreActions({
      set,
      get: () => state,
      deps,
      defaultChapterSort: 'positionAsc',
    });

    const refreshPromise = actions.refreshNovel({ silent: true });

    expect(state.loading).toBe(false);
    expect(state.fetching).toBe(false);
    expect(observedFlags).toEqual([]);
    expect(bootstrapNovelAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        loadedBatch: 2,
      }),
    );

    const updatedChapters = [chapter(1), chapter(2)];
    bootstrapDeferred.resolve({
      ok: true,
      novel: { ...novel, name: 'Updated Novel' },
      pages: ['1'],
      pageIndex: 0,
      chapters: updatedChapters,
      batchInformation: { batch: 2, total: 3, totalChapters: 3501 },
      firstUnreadChapter: chapter(2),
      scanlators: [],
      lastReadChanged: false,
    });
    await refreshPromise;

    expect(state.loading).toBe(false);
    expect(state.fetching).toBe(false);
    expect(state.novel?.name).toBe('Updated Novel');
    expect(state.chapters).toEqual(updatedChapters);
    expect(state.batchInformation).toEqual({
      batch: 2,
      total: 3,
      totalChapters: 3501,
    });
  });

  it('clears pre-existing fetching flag in silent refreshNovel finally when request is current', async () => {
    const bootstrapDeferred = deferred<{ ok: false; reason: 'error' }>();
    const bootstrapNovelAsync = jest
      .fn()
      .mockReturnValue(bootstrapDeferred.promise);
    let requestVersion = 0;

    let state = {
      novel,
      novelPath: novel.path,
      pluginId: novel.pluginId,
      pages: ['1'],
      pageIndex: 0,
      novelSettings: {
        sort: 'positionAsc',
        filter: [],
        showChapterTitles: true,
      },
      loading: false,
      fetching: true,
      chapters: [],
      batchInformation: { batch: 0, total: 0, totalChapters: 0 },
    } as unknown as NovelStoreState;

    const set: SetState = partial => {
      const update = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...update };
    };
    const deps = {
      bootstrapService: { bootstrapNovelAsync },
      chapterRequestCoordinator: {
        current: jest.fn(() => requestVersion),
        invalidate: jest.fn(() => ++requestVersion),
      },
      transformChapters: (chapters: ChapterInfo[]) => chapters,
    } as unknown as NovelStoreDependencies;
    const actions = createNovelStoreActions({
      set,
      get: () => state,
      deps,
      defaultChapterSort: 'positionAsc',
    });

    const refreshPromise = actions.refreshNovel({ silent: true });

    expect(state.fetching).toBe(true);
    bootstrapDeferred.resolve({ ok: false, reason: 'error' });
    await refreshPromise;

    expect(state.loading).toBe(false);
    expect(state.fetching).toBe(false);
  });

  it('clears pre-existing loading and fetching flags in silent refreshNovel on both success and error', async () => {
    const setupWithLoading = () => {
      const bootstrapDeferred = deferred<
        | {
            ok: true;
            novel: NovelInfo;
            pages: string[];
            pageIndex: number;
            chapters: ChapterInfo[];
            batchInformation: {
              batch: number;
              total: number;
              totalChapters: number;
            };
            firstUnreadChapter: ChapterInfo | undefined;
            scanlators: string[];
            lastReadChanged: boolean;
          }
        | { ok: false; reason: 'error' }
      >();
      const bootstrapNovelAsync = jest
        .fn()
        .mockReturnValue(bootstrapDeferred.promise);
      let requestVersion = 0;

      let state = {
        novel,
        novelPath: novel.path,
        pluginId: novel.pluginId,
        pages: ['1'],
        pageIndex: 0,
        novelSettings: {
          sort: 'positionAsc',
          filter: [],
          showChapterTitles: true,
        },
        loading: true,
        fetching: true,
        chapters: [],
        batchInformation: { batch: 0, total: 0, totalChapters: 0 },
      } as unknown as NovelStoreState;

      const set: SetState = partial => {
        const update = typeof partial === 'function' ? partial(state) : partial;
        state = { ...state, ...update };
      };
      const deps = {
        bootstrapService: { bootstrapNovelAsync },
        chapterRequestCoordinator: {
          current: jest.fn(() => requestVersion),
          invalidate: jest.fn(() => ++requestVersion),
        },
        transformChapters: (chapters: ChapterInfo[]) => chapters,
      } as unknown as NovelStoreDependencies;
      const actions = createNovelStoreActions({
        set,
        get: () => state,
        deps,
        defaultChapterSort: 'positionAsc',
      });

      return { actions, bootstrapDeferred, getState: () => state };
    };

    const successCase = setupWithLoading();
    const successPromise = successCase.actions.refreshNovel({ silent: true });
    expect(successCase.getState().loading).toBe(true);
    successCase.bootstrapDeferred.resolve({
      ok: true,
      novel,
      pages: ['1'],
      pageIndex: 0,
      chapters: [chapter(1)],
      batchInformation: { batch: 0, total: 0, totalChapters: 1 },
      firstUnreadChapter: chapter(1),
      scanlators: [],
      lastReadChanged: false,
    });
    await successPromise;
    expect(successCase.getState().loading).toBe(false);
    expect(successCase.getState().fetching).toBe(false);

    const errorCase = setupWithLoading();
    const errorPromise = errorCase.actions.refreshNovel({ silent: true });
    errorCase.bootstrapDeferred.resolve({ ok: false, reason: 'error' });
    await errorPromise;
    expect(errorCase.getState().loading).toBe(false);
    expect(errorCase.getState().fetching).toBe(false);
  });
});
