import { ChapterInfo, NovelInfo } from '@database/types';
import { getString } from '@i18n/translations';
import { createNovelStoreActions } from '../store/novelStore.actions';
import { createNovelSlice } from '../store/novelStore';

interface BootstrapServiceSlice {
  bootstrapNovelAsync: jest.Mock;
  bootstrapNovelSync: jest.Mock;
  getNextChapterBatch: jest.Mock;
  loadUpToBatch: jest.Mock;
}

const mockNovel: NovelInfo = {
  id: 1,
  path: '/novels/x',
  name: 'X',
  pluginId: 'plugin.test',
};

interface TestState {
  novel: NovelInfo | undefined;
  novelPath: string;
  pluginId: string;
  pageIndex: number;
  pages: string[];
  novelSettings: { filter: never[]; excludedScanlators: never[] };
  loading: boolean;
  fetching: boolean;
  error: string | undefined;
  lastRead: ChapterInfo | undefined;
}

const createHarness = (overrides: Partial<TestState> = {}) => {
  let state: TestState = {
    novel: undefined,
    novelPath: '/x',
    pluginId: 'plugin.test',
    pageIndex: 0,
    pages: [],
    novelSettings: { filter: [], excludedScanlators: [] },
    loading: false,
    fetching: false,
    error: undefined,
    lastRead: undefined,
    ...overrides,
  };

  const set = jest.fn(
    (partial: Partial<TestState> | ((s: TestState) => Partial<TestState>)) => {
      const patch = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...patch };
    },
  );
  const get = () => state;
  const bootstrapService: jest.Mocked<BootstrapServiceSlice> = {
    bootstrapNovelAsync: jest.fn(),
    bootstrapNovelSync: jest.fn(),
    getNextChapterBatch: jest.fn(),
    loadUpToBatch: jest.fn(),
  };
  let requestVersion = 0;
  const chapterRequestCoordinator = {
    current: jest.fn(() => requestVersion),
    invalidate: jest.fn(() => ++requestVersion),
  };
  const transformChapters = jest.fn(chs => chs);

  const persistPageIndex = jest.fn();
  const persistLastRead = jest.fn();
  const clearLastRead = jest.fn();

  const actions = createNovelStoreActions({
    //@ts-expect-error partial state/actions for testing
    set, //@ts-expect-error
    get,
    deps: {
      bootstrapService,
      chapterActionsDependencies: {} as never,
      chapterRequestCoordinator,
      transformChapters,
      persistPageIndex,
      persistLastRead,
      clearLastRead,
    } as never,
    defaultChapterSort: 'positionAsc',
  });

  return {
    actions,
    getState: () => state,
    bootstrapService,
    chapterRequestCoordinator,
    persistPageIndex,
    persistLastRead,
    clearLastRead,
  };
};

describe('novelStore.bootstrap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('starts in a loading state until the initial bootstrap completes', () => {
    const state = createNovelSlice({
      pluginId: 'plugin.test',
      novelPath: '/x',
      initialNovelSettings: {
        sort: 'positionAsc',
        filter: [],
        showChapterTitles: true,
      },
    });

    expect(state.loading).toBe(true);
    expect(state.fetching).toBe(true);
  });

  it('maps a missing novel to the not-found error', async () => {
    const harness = createHarness();
    harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: false,
      reason: 'missing-novel',
    });

    const ok = await harness.actions.bootstrapNovel();

    expect(ok).toBe(false);
    expect(harness.getState().error).toBe(getString('novelScreen.notFound'));
    expect(harness.getState().loading).toBe(false);
  });

  it.each([
    ['an Error', new Error('Daily limit reached')],
    ['a thrown string', 'Daily limit reached'],
    ['an error-like object', { message: ' Daily limit reached\n' }],
  ])('shows the reason carried by %s', async (_, error) => {
    const harness = createHarness();
    harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: false,
      reason: 'error',
      error,
    });

    const ok = await harness.actions.bootstrapNovel();

    expect(ok).toBe(false);
    expect(harness.getState().error).toBe('Daily limit reached');
    expect(harness.getState().loading).toBe(false);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['an Error without a message', new Error()],
    ['an Error with a blank message', new Error('  ')],
    ['an object without a message', { status: 500 }],
    ['an object with a non-text message', { message: { code: 1 } }],
  ])('falls back to the load-failed message for %s', async (_, error) => {
    const harness = createHarness();
    harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: false,
      reason: 'error',
      error,
    });

    await harness.actions.bootstrapNovel();

    expect(harness.getState().error).toBe(getString('novelScreen.loadFailed'));
  });

  it('maps a missing-chapters failure to the unable-to-get-novel message', async () => {
    const harness = createHarness();
    harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: false,
      reason: 'missing-chapters',
    });

    const ok = await harness.actions.bootstrapNovel();

    expect(ok).toBe(false);
    expect(harness.getState().error).toBe(
      getString('updatesScreen.unableToGetNovel'),
    );
    expect(harness.getState().loading).toBe(false);
  });

  it('clears the error on a successful bootstrap', async () => {
    const harness = createHarness({ error: 'previous error' });
    harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: true,
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      scanlators: [],
      chapters: [],
      batchInformation: { batch: 0, total: 0, totalChapters: 0 },
      firstUnreadChapter: undefined,
    });

    const ok = await harness.actions.bootstrapNovel();

    expect(ok).toBe(true);
    expect(harness.getState().error).toBeUndefined();
    expect(harness.getState().novel).toBe(mockNovel);
  });

  it('persists reconciled lastRead or clears stale lastRead when bootstrap reports lastReadChanged', async () => {
    const reconciled = {
      id: 231,
      novelId: 1,
      name: 'Chapter 231',
      path: '/ch/231',
    };
    const harness = createHarness();
    harness.bootstrapService.bootstrapNovelSync.mockReturnValue({
      ok: true,
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      scanlators: [],
      chapters: [],
      batchInformation: { batch: 0, total: 0, totalChapters: 0 },
      firstUnreadChapter: undefined,
      lastRead: reconciled,
      lastReadChanged: true,
    });

    expect(harness.actions.bootstrapNovelSync()).toBe(true);
    expect(harness.persistLastRead).toHaveBeenCalledWith(reconciled);
    expect(
      (harness.getState() as unknown as { lastRead?: unknown }).lastRead,
    ).toEqual(reconciled);

    const asyncHarness = createHarness();
    asyncHarness.bootstrapService.bootstrapNovelAsync.mockResolvedValue({
      ok: true,
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      scanlators: [],
      chapters: [],
      batchInformation: { batch: 0, total: 0, totalChapters: 0 },
      firstUnreadChapter: undefined,
      lastRead: undefined,
      lastReadChanged: true,
    });

    await asyncHarness.actions.bootstrapNovel();
    expect(asyncHarness.clearLastRead).toHaveBeenCalled();
    expect(
      (asyncHarness.getState() as unknown as { lastRead?: unknown }).lastRead,
    ).toBeUndefined();
  });

  const makeChapter = (id: number): ChapterInfo =>
    ({
      id,
      novelId: 1,
      name: `Chapter ${id}`,
      path: `/ch/${id}`,
    }) as ChapterInfo;

  const makeBootstrapSuccess = (overrides: Record<string, unknown> = {}) => ({
    ok: true,
    novel: mockNovel,
    pages: ['1'],
    pageIndex: 0,
    scanlators: [],
    chapters: [],
    batchInformation: { batch: 0, total: 0, totalChapters: 0 },
    firstUnreadChapter: undefined,
    ...overrides,
  });

  it.each(['bootstrapNovel', 'refreshNovel'] as const)(
    'keeps the saved page when %s finds no chapters',
    async action => {
      const harness = createHarness({ pageIndex: 3 });
      harness.bootstrapService.bootstrapNovelAsync.mockResolvedValue(
        makeBootstrapSuccess(),
      );
      await harness.actions[action]();
      expect(harness.persistPageIndex).not.toHaveBeenCalled();

      const loaded = createHarness({ pageIndex: 3 });
      loaded.bootstrapService.bootstrapNovelAsync.mockResolvedValue(
        makeBootstrapSuccess({ chapters: [makeChapter(1)] }),
      );
      await loaded.actions[action]();
      expect(loaded.persistPageIndex).toHaveBeenCalledWith(0);
    },
  );

  const mockDeferredBootstrap = (harness: ReturnType<typeof createHarness>) => {
    let resolvePromise!: (value: unknown) => void;
    harness.bootstrapService.bootstrapNovelAsync.mockImplementation(
      () =>
        new Promise(res => {
          resolvePromise = res;
        }),
    );
    return { resolve: (value: unknown) => resolvePromise(value) };
  };

  it('does not overwrite a newer lastRead set while bootstrapNovel is in flight', async () => {
    const oldChapter = makeChapter(10);
    const newerChapter = makeChapter(11);
    const harness = createHarness({ lastRead: oldChapter });
    const { resolve } = mockDeferredBootstrap(harness);

    const bootstrapPromise = harness.actions.bootstrapNovel();
    harness.actions.setLastRead(newerChapter);
    harness.persistLastRead.mockClear();
    harness.clearLastRead.mockClear();

    resolve(
      makeBootstrapSuccess({ lastRead: oldChapter, lastReadChanged: true }),
    );
    await bootstrapPromise;

    expect(harness.getState().novel).toBe(mockNovel);
    expect(harness.getState().lastRead).toEqual(newerChapter);
    expect(harness.persistLastRead).not.toHaveBeenCalledWith(oldChapter);
    expect(harness.clearLastRead).not.toHaveBeenCalled();
  });

  it('does not overwrite a newer lastRead set while refreshNovel is in flight', async () => {
    const oldChapter = makeChapter(10);
    const newerChapter = makeChapter(11);
    const harness = createHarness({ lastRead: oldChapter });
    const { resolve } = mockDeferredBootstrap(harness);

    const refreshPromise = harness.actions.refreshNovel();
    harness.actions.setLastRead(newerChapter);
    harness.persistLastRead.mockClear();
    harness.clearLastRead.mockClear();

    resolve(
      makeBootstrapSuccess({ lastRead: undefined, lastReadChanged: true }),
    );
    await refreshPromise;

    expect(harness.getState().novel).toBe(mockNovel);
    expect(harness.getState().lastRead).toEqual(newerChapter);
    expect(harness.clearLastRead).not.toHaveBeenCalled();
    expect(harness.persistLastRead).not.toHaveBeenCalled();
  });
});
