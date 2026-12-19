import { act, renderHook, waitFor } from '@testing-library/react-native';
import { initialTranslateSettings } from '@hooks/persisted/useTranslateSettings';
import useChapter from '../useChapter';
import * as translation from '@utils/translate';
import { showToast } from '@utils/showToast';
import NativeFile from '@modules/native-file';
import NativeVolumeButtonListener from '@modules/native-volume-button-listener';
import NativeBackgroundTasks from '@modules/native-background-tasks';
import { backgroundTasks } from '@services/backgroundTasks/backgroundTasks';

jest.mock('@services/backgroundTasks/backgroundTasks', () => ({
  backgroundTasks: {
    enqueueNextTranslation: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));

const mockUseNovelActions = jest.fn();
const mockUseChapterGeneralSettings = jest.fn();
const mockUseTranslateSettings = jest.fn();
const mockUseLibrarySettings = jest.fn();
const mockUseAppSettings = jest.fn();
const mockUseTracker = jest.fn();
const mockUseTrackedNovel = jest.fn();
const mockUseFullscreenMode = jest.fn();

const mockGetDbChapter = jest.fn();
const mockGetChapterByPath = jest.fn();
const mockGetChapterCount = jest.fn();
const mockGetNextChapter = jest.fn();
const mockGetPrevChapter = jest.fn();
const mockInsertChapters = jest.fn();
const mockInsertHistory = jest.fn();
const mockFetchChapter = jest.fn();
const mockFetchPage = jest.fn();
const mockSanitizeChapterText = jest.fn();
const mockParseChapterNumber = jest.fn();

const mockUseNovelValue = jest.fn();

jest.mock('@screens/novel/NovelContext', () => ({
  useNovelActions: () => mockUseNovelActions(),
  useNovelValue: (key: string) => mockUseNovelValue(key),
}));

jest.mock('@hooks/persisted', () => ({
  useChapterGeneralSettings: () => mockUseChapterGeneralSettings(),
  useTranslateSettings: () => mockUseTranslateSettings(),
  useLibrarySettings: () => mockUseLibrarySettings(),
  useAppSettings: () => mockUseAppSettings(),
  useTracker: () => mockUseTracker(),
  useTrackedNovel: (...args: unknown[]) => mockUseTrackedNovel(...args),
}));

jest.mock('@hooks', () => ({
  useFullscreenMode: () => mockUseFullscreenMode(),
}));

let mockIsFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockIsFocused,
}));

jest.mock('@database/queries/ChapterQueries', () => ({
  getChapter: (...args: unknown[]) => mockGetDbChapter(...args),
  getChapterByPath: (...args: unknown[]) => mockGetChapterByPath(...args),
  getChapterCount: (...args: unknown[]) => mockGetChapterCount(...args),
  getNextChapter: (...args: unknown[]) => mockGetNextChapter(...args),
  getPrevChapter: (...args: unknown[]) => mockGetPrevChapter(...args),
  insertChapters: (...args: unknown[]) => mockInsertChapters(...args),
}));

jest.mock('@database/queries/HistoryQueries', () => ({
  insertHistory: (...args: unknown[]) => mockInsertHistory(...args),
}));

jest.mock('@services/plugin/fetch', () => ({
  fetchChapter: (...args: unknown[]) => mockFetchChapter(...args),
  fetchPage: (...args: unknown[]) => mockFetchPage(...args),
}));

jest.mock('../../utils/sanitizeChapterText', () => ({
  sanitizeChapterText: (...args: unknown[]) => mockSanitizeChapterText(...args),
}));

jest.mock('@utils/parseChapterNumber', () => ({
  parseChapterNumber: (...args: unknown[]) => mockParseChapterNumber(...args),
}));

jest.mock('expo-speech', () => ({
  stop: jest.fn(),
}));

const makeChapter = (id: number, page = '1') => ({
  id,
  novelId: 7,
  name: `Chapter ${id}`,
  path: `/chapter/${id}`,
  page,
  position: id,
  unread: true,
  isDownloaded: false,
  bookmark: false,
  progress: 0,
  releaseTime: '2026-01-01',
  updatedTime: '2026-01-01',
  readTime: '2026-01-01',
  timeSpent: 0,
});

const makeNovel = () => ({
  id: 7,
  pluginId: 'plugin.reader',
  path: '/novel/test',
  name: 'Novel Test',
  totalPages: 3,
  inLibrary: true,
});

const createDeferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
};

const createStore = (
  cacheSeed: Record<number, string | Promise<string>> = {},
) => {
  const cache = new Map<number, string | Promise<string>>(
    Object.entries(cacheSeed).map(([k, v]) => [Number(k), v]),
  );
  const chapterTextCache = {
    read: jest.fn((chapterId: number) => cache.get(chapterId)),
    write: jest.fn((chapterId: number, value: string | Promise<string>) => {
      cache.set(chapterId, value);
    }),
    remove: jest.fn((chapterId: number) => {
      cache.delete(chapterId);
    }),
    clear: jest.fn(() => cache.clear()),
  };
  const state = {
    markChapterRead: jest.fn(),
    updateChapterProgress: jest.fn(),
    chapterTextCache,
    setLastRead: jest.fn(),
    increaseTimeSpent: jest.fn(),
  };

  return {
    getState: () => state,
    subscribe: jest.fn(() => () => {}),
    state,
    chapterTextCache,
  };
};

const mockInternet = jest.mocked(NativeBackgroundTasks.isInternetAvailable!);
const mockListener = jest.mocked(NativeBackgroundTasks.addListener!);

describe('useChapter', () => {
  const initialChapter = makeChapter(1, '1');
  const nextChapter = makeChapter(2, '1');
  const novel = makeNovel();

  /**
   * The hook keeps `hidden` separate from the rest so the reader chrome can
   * toggle without invalidating the chapter context; flattening both keeps the
   * assertions below focused on behaviour.
   */
  const useFlatChapter = (chapter: ReturnType<typeof makeChapter>) => {
    const { hidden, chapterContext } = useChapter(
      { current: null },
      chapter,
      novel,
    );

    return { hidden, ...chapterContext };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused = true;
    mockInternet.mockResolvedValue(true);
    (NativeFile.exists as jest.Mock).mockReturnValue(false);
    // The native module rejects when the chapter is not downloaded.
    (NativeFile.readFile as jest.Mock).mockRejectedValue(
      new Error('File not found'),
    );

    mockUseChapterGeneralSettings.mockReturnValue({
      autoScroll: false,
      autoScrollInterval: 1,
      autoScrollOffset: 100,
      useVolumeButtons: false,
      volumeButtonsOffset: 100,
      pageReader: false,
      invertVolumeButtons: false,
      pageReaderDisableAnimation: false,
    });
    mockUseTranslateSettings.mockReturnValue(initialTranslateSettings);
    mockUseLibrarySettings.mockReturnValue({ incognitoMode: false });
    mockUseAppSettings.mockReturnValue({
      timeTrackingEnabled: true,
      inactivityTimeoutMs: 60000,
    });
    mockUseTracker.mockReturnValue({ tracker: { id: 'tracker' } });
    mockUseTrackedNovel.mockReturnValue({
      trackedNovel: { progress: 1 },
      updateAllTrackedNovels: jest.fn(),
    });
    mockUseFullscreenMode.mockReturnValue({
      setImmersiveMode: jest.fn(),
      showStatusAndNavBar: jest.fn(),
    });

    mockGetDbChapter.mockResolvedValue(initialChapter);
    mockGetChapterByPath.mockResolvedValue(undefined);
    mockGetChapterCount.mockResolvedValue(1);
    mockGetNextChapter.mockResolvedValue(undefined);
    mockGetPrevChapter.mockResolvedValue(undefined);
    mockInsertChapters.mockResolvedValue(undefined);
    mockInsertHistory.mockResolvedValue(undefined);
    mockFetchChapter.mockResolvedValue('chapter body');
    mockFetchPage.mockResolvedValue({ chapters: [] });
    mockSanitizeChapterText.mockImplementation(
      (
        _pluginId: string,
        _novelName: string,
        _chapterName: string,
        text: string,
      ) => `SANITIZED:${text}`,
    );
    mockParseChapterNumber.mockReturnValue(5);
  });

  it('uses chapterTextCache on initial load and avoids duplicate fetch for cached chapter text', async () => {
    const store = createStore({ [initialChapter.id]: 'cached chapter body' });
    mockUseNovelActions.mockReturnValue(store.state);

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(mockFetchChapter).not.toHaveBeenCalled();
    // Cached entries are already sanitized, so they are rendered as they are.
    expect(result.current.chapterText).toBe('cached chapter body');
    expect(mockSanitizeChapterText).not.toHaveBeenCalled();
    expect(store.chapterTextCache.write).not.toHaveBeenCalledWith(
      initialChapter.id,
      expect.anything(),
    );
  });

  const readAheadSettings = {
    ...initialTranslateSettings,
    translateEnabled: true,
    translateTargetLanguage: 'ar',
    downloadNextTranslation: true,
  };
  const bilingualHtml =
    '<p class="original-text">Hello</p><p class="translated-text">مرحبا</p>';
  it('shows the original while translating and keeps live progress and neighbours', async () => {
    const pending = createDeferred<string>();
    const provider = jest
      .spyOn(translation, 'translateHtml')
      .mockReturnValueOnce(pending.promise);
    const original = '<p>Read now</p>';
    mockUseNovelActions.mockReturnValue(
      createStore({ 1: original, 2: 'Next' }).state,
    );
    mockUseTranslateSettings.mockReturnValue({
      ...readAheadSettings,
      downloadNextTranslation: false,
    });
    mockGetNextChapter.mockResolvedValueOnce(nextChapter);
    try {
      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() =>
        expect(result.current.nextChapter).toEqual(nextChapter),
      );
      expect(result.current.loading).toBe(false);
      expect(result.current.chapterText).toBe(original);
      expect(provider).toHaveBeenCalledTimes(1);
      const translated =
        '<p class="original-text">Read now</p><p class="translated-text">اقرأ الآن</p>';
      await act(async () => {
        result.current.saveProgress(58);
        pending.resolve(translated);
      });
      await waitFor(() => expect(result.current.chapterText).toBe(translated));
      expect(result.current.getRebuildTarget()?.chapter.progress).toBe(58);
      expect(result.current.getRebuildTarget()?.html).toBe(translated);
      expect(result.current.nextChapter).toEqual(nextChapter);
      expect(mockGetNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      provider.mockRestore();
    }
  });

  it('ignores a late translation after the reader navigates away from its preview', async () => {
    const pending = createDeferred<string>();
    const provider = jest
      .spyOn(translation, 'translateHtml')
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(bilingualHtml);
    mockUseNovelActions.mockReturnValue(
      createStore({ 1: 'First', 2: 'Second' }).state,
    );
    mockUseTranslateSettings.mockReturnValue({
      ...readAheadSettings,
      downloadNextTranslation: false,
    });
    mockGetNextChapter.mockResolvedValueOnce(nextChapter);
    try {
      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() =>
        expect(result.current.nextChapter).toEqual(nextChapter),
      );
      await act(async () => {
        await result.current.navigateChapter('NEXT');
      });
      await waitFor(() =>
        expect(result.current.chapterText).toBe(bilingualHtml),
      );
      await act(async () => {
        pending.resolve('<p>Stale</p>');
      });
      expect(result.current.chapter.id).toBe(nextChapter.id);
      expect(result.current.chapterText).toBe(bilingualHtml);
      expect(NativeFile.writeFile).not.toHaveBeenCalledWith(
        expect.anything(),
        '<p>Stale</p>',
      );
    } finally {
      provider.mockRestore();
    }
  });

  const cachedCurrent = () => {
    mockUseNovelActions.mockReturnValue(createStore().state);
    mockUseTranslateSettings.mockReturnValue(readAheadSettings);
    mockGetNextChapter.mockResolvedValueOnce(nextChapter);
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/1/ar.gtx.html'));
    jest.mocked(NativeFile.readFile).mockResolvedValue(bilingualHtml);
  };

  it('saves only the next chapter in the background instead of also fetching it in the reader', async () => {
    cachedCurrent();
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() =>
      expect(backgroundTasks.enqueueNextTranslation).toHaveBeenCalledWith(
        novel,
        nextChapter,
      ),
    );
    expect(result.current.chapterText).toContain('مرحبا');
    expect(backgroundTasks.enqueueNextTranslation).toHaveBeenCalledTimes(1);
    expect(mockFetchChapter).not.toHaveBeenCalled();
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
  });

  it('does not queue a validated offline translation or save automatic downloads in incognito', async () => {
    cachedCurrent();
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/ar.gtx.html'));
    const { result, rerender } = renderHook(() =>
      useFlatChapter(initialChapter),
    );
    await waitFor(() =>
      expect(NativeFile.readFile).toHaveBeenCalledWith(
        expect.stringContaining('/2/ar.gtx.html'),
      ),
    );
    expect(result.current.readAhead).toBe(true);
    mockUseLibrarySettings.mockReturnValue({ incognitoMode: true });
    rerender({});
    expect(result.current.readAhead).toBe(false);
    expect(backgroundTasks.enqueueNextTranslation).not.toHaveBeenCalled();
    expect(mockFetchChapter).not.toHaveBeenCalled();
  });

  it('starts preparing a downloaded original immediately when the option is switched on mid-chapter', async () => {
    cachedCurrent();
    const downloaded = { ...nextChapter, isDownloaded: true };
    mockGetNextChapter.mockReset().mockResolvedValueOnce(downloaded);
    mockUseTranslateSettings.mockReturnValue({
      ...readAheadSettings,
      downloadNextTranslation: false,
    });
    const { result, rerender } = renderHook(() =>
      useFlatChapter(initialChapter),
    );
    await waitFor(() => expect(result.current.nextChapter).toEqual(downloaded));
    expect(backgroundTasks.enqueueNextTranslation).not.toHaveBeenCalled();
    mockUseTranslateSettings.mockReturnValue(readAheadSettings);
    rerender({});
    await waitFor(() =>
      expect(backgroundTasks.enqueueNextTranslation).toHaveBeenCalledWith(
        novel,
        downloaded,
      ),
    );
    expect(mockGetNextChapter).toHaveBeenCalledTimes(1);
  });

  it('retries the next source page on reconnect without reloading the cached translation', async () => {
    cachedCurrent();
    const nextPageChapter = makeChapter(2, '2');
    mockGetNextChapter.mockReset().mockResolvedValue(undefined);
    mockGetChapterCount.mockResolvedValue(0);
    mockFetchPage
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async () => {
        mockGetNextChapter.mockResolvedValue(nextPageChapter);
        return { chapters: [{ name: nextPageChapter.name }] };
      });
    mockInternet.mockResolvedValue(false);
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() => expect(result.current.chapterText).toContain('مرحبا'));
    expect(result.current.nextChapter).toBeUndefined();
    expect(backgroundTasks.enqueueNextTranslation).not.toHaveBeenCalled();
    expect(mockListener).toHaveBeenCalled();
    const [[, change]] = mockListener.mock.calls;
    mockInternet.mockResolvedValue(true);
    await act(async () => {
      change({ available: true });
      change({ available: true });
    });
    await waitFor(() =>
      expect(backgroundTasks.enqueueNextTranslation).toHaveBeenCalledWith(
        novel,
        nextPageChapter,
      ),
    );
    expect(result.current.nextChapter).toEqual(nextPageChapter);
    expect(mockFetchPage).toHaveBeenCalledTimes(2);
    expect(backgroundTasks.enqueueNextTranslation).toHaveBeenCalledTimes(1);
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
  });

  it('opens the original offline and translates once at the live reading position on reconnect', async () => {
    const original = '<p>Interesting story</p>';
    mockUseNovelActions.mockReturnValue(createStore({ 1: original }).state);
    mockUseTranslateSettings.mockReturnValue(readAheadSettings);
    mockInternet.mockResolvedValue(false);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [[['قصة ممتعة']]],
    } as Response);
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() => expect(result.current.chapterText).toBe(original));
    expect(fetchSpy).not.toHaveBeenCalled();
    const [[, change]] = mockListener.mock.calls;
    mockInternet.mockResolvedValue(true);
    await act(async () => {
      result.current.saveProgress(47);
      change({ available: true });
      change({ available: true });
    });
    await waitFor(() =>
      expect(result.current.chapterText).toContain('قصة ممتعة'),
    );
    expect(result.current.chapter.progress).toBe(47);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(mockFetchChapter).not.toHaveBeenCalled();
  });

  it('reads a legacy dual translation offline when there is no downloaded original and migration fails', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockUseTranslateSettings.mockReturnValue({
      ...initialTranslateSettings,
      translateEnabled: true,
      translateTargetLanguage: 'ar',
    });
    mockFetchChapter.mockRejectedValue(new Error('offline'));
    const legacy = '/translation_cache/' + initialChapter.id + '_ar.html';
    const text =
      '<p class="original-text">Example</p><p class="translated-text">مثال</p>';
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith(legacy));
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith(legacy)) return text;
      throw new Error('No downloaded file');
    });
    jest.mocked(NativeFile.mkdir).mockRejectedValueOnce(new Error('No space'));
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.chapterText).toBe('SANITIZED:' + text);
    expect(mockFetchChapter).not.toHaveBeenCalled();
    expect(NativeFile.unlink).not.toHaveBeenCalled();
    expect(NativeFile.writeFile).not.toHaveBeenCalled();
  });

  it('opens cached Arabic dual text for a downloaded chapter offline', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Offline'));
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockUseTranslateSettings.mockReturnValue({
      ...initialTranslateSettings,
      translateEnabled: true,
      translateTargetLanguage: 'ar',
      translateMode: 'dual',
    });
    const chapter = { ...initialChapter, isDownloaded: true };
    mockGetDbChapter.mockResolvedValue(chapter);
    const bilingual =
      '<p class="original-text">Hello</p><p class="translated-text">مرحبا</p>';
    jest.mocked(NativeFile.exists).mockResolvedValueOnce(true);
    jest.mocked(NativeFile.readFile).mockResolvedValueOnce(bilingual);

    const { result } = renderHook(() => useFlatChapter(chapter));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.chapterText).toBe('SANITIZED:' + bilingual);
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
    expect(NativeFile.readFile).toHaveBeenCalledWith(
      expect.stringContaining(
        '/translation_cache/v2/plugin.reader/7/' + chapter.id + '/ar.gtx.html',
      ),
    );
    expect(store.chapterTextCache.write).not.toHaveBeenCalled();
    expect(mockFetchChapter).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('does not fetch the next original when both chapters are cached only as dual translations', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockUseTranslateSettings.mockReturnValue({
      ...initialTranslateSettings,
      translateEnabled: true,
      translateTargetLanguage: 'ar',
      translateMode: 'dual',
    });
    mockGetNextChapter.mockResolvedValueOnce(nextChapter);
    const bilingual =
      '<p class="original-text">Example</p><p class="translated-text">مثال</p>';
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/ar.gtx.html'));
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/ar.gtx.html')) return bilingual;
      throw new Error('No downloaded original');
    });
    mockFetchChapter.mockRejectedValue(new Error('Offline'));
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() =>
      expect(NativeFile.exists).toHaveBeenCalledWith(
        expect.stringContaining('/' + nextChapter.id + '/ar.gtx.html'),
      ),
    );
    expect(result.current.nextChapter).toEqual(nextChapter);
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.navigateChapter('NEXT');
    });
    expect(result.current.chapterText).toBe('SANITIZED:' + bilingual);
    expect(mockFetchChapter).not.toHaveBeenCalled();
  });

  it('discards a delayed prefetch when the reader closes during the cache check', async () => {
    mockUseNovelActions.mockReturnValue(createStore().state);
    mockUseTranslateSettings.mockReturnValue({
      ...initialTranslateSettings,
      translateEnabled: true,
      translateTargetLanguage: 'ar',
    });
    mockGetNextChapter.mockResolvedValueOnce(nextChapter);
    const pending = createDeferred<boolean>();
    const suffix = '/' + nextChapter.id + '/ar.gtx.html';
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path =>
        path.endsWith(suffix) ? pending.promise : path.endsWith('/ar.gtx.html'),
      );
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValueOnce('<p class="translated-text">مثال</p>');
    const { unmount } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() =>
      expect(NativeFile.exists).toHaveBeenCalledWith(
        expect.stringContaining(suffix),
      ),
    );
    unmount();
    pending.resolve(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
    expect(mockFetchChapter).not.toHaveBeenCalled();
  });

  it('renders a downloaded chapter from storage without touching the network', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    (NativeFile.readFile as jest.Mock).mockResolvedValue('downloaded body');

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapterText).toBe('SANITIZED:downloaded body');
    expect(mockFetchChapter).not.toHaveBeenCalled();
    // A single native call doubles as the existence check.
    expect(NativeFile.readFile).toHaveBeenCalledTimes(1);
    expect(NativeFile.exists).not.toHaveBeenCalled();
  });

  it('renders the chapter before its adjacent chapters are resolved', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    (NativeFile.readFile as jest.Mock).mockResolvedValue('downloaded body');

    const deferredNextChapter = createDeferred<unknown>();
    mockGetNextChapter.mockReturnValue(deferredNextChapter.promise);

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    // The neighbouring chapter lookups must not gate the first render.
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.chapterText).toBe('SANITIZED:downloaded body');
    expect(result.current.nextChapter).toBeUndefined();

    await act(async () => {
      deferredNextChapter.resolve(nextChapter);
      await deferredNextChapter.promise;
    });

    await waitFor(() =>
      expect(result.current.nextChapter).toEqual(nextChapter),
    );
  });

  it('allows Next while Previous is pending and ignores its late failure after navigation', async () => {
    const store = createStore({ 1: 'Chapter one', 2: 'Chapter two' });
    mockUseNovelActions.mockReturnValue(store.state);
    const previous = createDeferred<unknown>();
    mockGetPrevChapter
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(initialChapter);
    mockGetNextChapter
      .mockResolvedValueOnce(nextChapter)
      .mockResolvedValueOnce(makeChapter(3));
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() =>
      expect(result.current.nextChapter).toEqual(nextChapter),
    );
    await act(async () => {
      await result.current.navigateChapter('NEXT');
    });
    await waitFor(() => expect(result.current.nextChapter?.id).toBe(3));
    await act(async () => {
      previous.reject(new Error('Previous lookup failed'));
    });
    expect(result.current.chapter.id).toBe(2);
    expect(result.current.nextChapter?.id).toBe(3);
    expect(result.current.prevChapter?.id).toBe(1);
  });

  it('ignores a late next lookup from an earlier chapter even if the names match', async () => {
    const store = createStore({ 1: 'Chapter one', 2: 'Chapter two' });
    mockUseNovelActions.mockReturnValue(store.state);
    const previousNext = createDeferred<unknown>();
    mockGetNextChapter
      .mockReturnValueOnce(previousNext.promise)
      .mockResolvedValueOnce(makeChapter(3));
    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.getChapter({
        ...nextChapter,
        name: initialChapter.name,
      });
    });
    await waitFor(() => expect(result.current.nextChapter?.id).toBe(3));
    await act(async () => {
      previousNext.resolve(nextChapter);
    });
    expect(result.current.nextChapter?.id).toBe(3);
  });

  it('hydrates the initial chapter from the database before rendering reader progress', async () => {
    const store = createStore({ [initialChapter.id]: 'cached chapter body' });
    const hydratedChapter = { ...initialChapter, progress: 56 };
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockResolvedValue(hydratedChapter);

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapter.progress).toBe(56);
  });

  it('uses database progress as the source of truth on initial open', async () => {
    const routeChapter = { ...initialChapter, progress: 72 };
    const dbChapter = { ...initialChapter, progress: 12 };
    const store = createStore({ [initialChapter.id]: 'cached chapter body' });
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockResolvedValue(dbChapter);

    const { result } = renderHook(() => useFlatChapter(routeChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapter.progress).toBe(12);
  });

  it('resolves by (novelId, path) and never writes foreign history when routeChapter.id collides with another novel', async () => {
    const staleRouteChapter = {
      ...initialChapter,
      id: 24788,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
    };
    const foreignChapter = {
      ...initialChapter,
      id: 24788,
      novelId: 999,
      path: '/foreign/511',
      name: 'Foreign Chapter 511',
    };
    const realChapter = {
      ...initialChapter,
      id: 231,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
      progress: 22,
    };
    const store = createStore({ [realChapter.id]: 'real chapter body' });
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockImplementation(async (id: number) =>
      id === 24788 ? foreignChapter : realChapter,
    );
    mockGetChapterByPath.mockResolvedValue(realChapter);

    const { result, unmount } = renderHook(() =>
      useFlatChapter(staleRouteChapter),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(mockGetChapterByPath).toHaveBeenCalledWith(novel.id, '/chapter/231');
    expect(result.current.chapter.id).toBe(231);
    expect(result.current.chapter.name).toBe('Chapter 231');

    unmount();

    expect(mockInsertHistory).not.toHaveBeenCalledWith(24788);
    expect(store.state.setLastRead).not.toHaveBeenCalledWith(foreignChapter);
  });

  it('reloads HTML and clears chapterTextCache when stale id collides with a downloaded chapter on disk', async () => {
    const staleRouteChapter = {
      ...initialChapter,
      id: 24788,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
    };
    const foreignChapter = {
      ...initialChapter,
      id: 24788,
      novelId: 999,
      path: '/foreign/511',
      name: 'Foreign Chapter 511',
    };
    const realChapter = {
      ...initialChapter,
      id: 231,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
      isDownloaded: false,
    };
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockImplementation(async (id: number) =>
      id === 24788 ? foreignChapter : realChapter,
    );
    mockGetChapterByPath.mockResolvedValue(realChapter);
    (NativeFile.readFile as jest.Mock).mockImplementation(
      async (filePath: string) => {
        if (filePath.includes('/24788/')) {
          return 'wrong downloaded body';
        }
        throw new Error('File not found');
      },
    );
    mockFetchChapter.mockResolvedValue('real chapter 231 body');

    const { result } = renderHook(() => useFlatChapter(staleRouteChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapterText).toBe('SANITIZED:real chapter 231 body');
    expect(store.chapterTextCache.remove).toHaveBeenCalledWith(24788);
  });

  it('reloads HTML when routeChapter id matches but novelId is stale and collides on disk', async () => {
    const staleRouteChapter = {
      ...initialChapter,
      id: 231,
      novelId: 999,
      path: '/chapter/231',
      name: 'Chapter 231',
    };
    const realChapter = {
      ...initialChapter,
      id: 231,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
      isDownloaded: false,
    };
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockResolvedValue(realChapter);
    (NativeFile.readFile as jest.Mock).mockImplementation(
      async (filePath: string) => {
        if (filePath.includes('/999/231/')) {
          return 'wrong novel 999 body';
        }
        throw new Error('File not found');
      },
    );
    mockFetchChapter.mockResolvedValue('real chapter 231 body');

    const { result } = renderHook(() => useFlatChapter(staleRouteChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapterText).toBe('SANITIZED:real chapter 231 body');
  });

  it('opens a downloaded restored chapter offline when the stale route chapter fails to load', async () => {
    const staleRouteChapter = {
      ...initialChapter,
      id: 24788,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
    };
    const realChapter = {
      ...initialChapter,
      id: 231,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
      isDownloaded: true,
    };
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockImplementation(async (id: number) =>
      id === 24788 ? undefined : realChapter,
    );
    mockGetChapterByPath.mockResolvedValue(realChapter);
    (NativeFile.readFile as jest.Mock).mockImplementation(
      async (filePath: string) => {
        if (filePath.includes('/231/')) {
          return 'offline restored body';
        }
        throw new Error('File not found');
      },
    );
    mockFetchChapter.mockRejectedValue(new Error('Network request failed'));

    const { result } = renderHook(() => useFlatChapter(staleRouteChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeUndefined();
    expect(result.current.chapter.id).toBe(231);
    expect(result.current.chapterText).toBe('SANITIZED:offline restored body');
    expect(store.chapterTextCache.remove).toHaveBeenCalledWith(24788);
  });

  it('keeps the restored chapter cached when a late-failing speculative load shares the same chapter id', async () => {
    const staleRouteChapter = {
      ...initialChapter,
      id: 231,
      novelId: 999,
      path: '/chapter/231',
      name: 'Chapter 231',
    };
    const realChapter = {
      ...initialChapter,
      id: 231,
      novelId: novel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
      isDownloaded: true,
    };
    const deferredSpeculativeFetch = createDeferred<string>();
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetDbChapter.mockResolvedValue(realChapter);
    (NativeFile.readFile as jest.Mock).mockImplementation(
      async (filePath: string) => {
        if (filePath.includes(`/${novel.id}/231/`)) {
          return 'restored cached body';
        }
        throw new Error('File not found');
      },
    );
    mockFetchChapter.mockReturnValue(deferredSpeculativeFetch.promise);

    const { result } = renderHook(() => useFlatChapter(staleRouteChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.chapterText).toBe('SANITIZED:restored cached body');
    const cachedAfterRestore = store.chapterTextCache.read(231);
    expect(cachedAfterRestore).toBeDefined();

    deferredSpeculativeFetch.reject(new Error('late timeout'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(store.chapterTextCache.read(231)).toBe(cachedAfterRestore);
    await expect(store.chapterTextCache.read(231)).resolves.toBe(
      'SANITIZED:restored cached body',
    );
  });

  it('updates chapter progress, caps at 100, and marks chapter read/tracker progress near completion', async () => {
    const store = createStore();
    const updateAllTrackedNovels = jest.fn();
    mockUseTrackedNovel.mockReturnValue({
      trackedNovel: { progress: 2 },
      updateAllTrackedNovels,
    });
    mockUseNovelActions.mockReturnValue(store.state);

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.saveProgress(40);
      result.current.saveProgress(130);
    });

    expect(store.state.updateChapterProgress).toHaveBeenNthCalledWith(
      1,
      initialChapter.id,
      40,
    );
    expect(store.state.updateChapterProgress).toHaveBeenNthCalledWith(
      2,
      initialChapter.id,
      100,
    );
    expect(store.state.markChapterRead).toHaveBeenCalledTimes(1);
    expect(store.state.markChapterRead).toHaveBeenCalledWith(initialChapter.id);
    expect(mockParseChapterNumber).toHaveBeenCalledWith(
      novel.name,
      initialChapter.name,
    );
    expect(updateAllTrackedNovels).toHaveBeenCalledWith({ progress: 5 });
  });

  it('sets error and drops the failed load from the cache so a retry refetches', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockFetchChapter.mockRejectedValueOnce(new Error('network failed'));

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.error).toBe('network failed'));
    expect(result.current.loading).toBe(false);
    expect(result.current.chapterText).toBe('');
    expect(store.chapterTextCache.read(initialChapter.id)).toBeUndefined();

    mockFetchChapter.mockResolvedValue('recovered body');
    await act(async () => {
      result.current.refetch();
    });

    await waitFor(() =>
      expect(result.current.chapterText).toBe('SANITIZED:recovered body'),
    );
  });

  it('drops an empty chapter from the cache so a refresh refetches', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockFetchChapter.mockResolvedValueOnce('   ');

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.chapterText).toBe('SANITIZED:   ');
    expect(store.chapterTextCache.read(initialChapter.id)).toBeUndefined();

    mockFetchChapter.mockResolvedValue('recovered body');
    await act(async () => {
      result.current.refetch();
    });

    await waitFor(() =>
      expect(result.current.chapterText).toBe('SANITIZED:recovered body'),
    );
    expect(mockFetchChapter).toHaveBeenCalledTimes(2);
  });

  it('reuses prefetched promise cache to avoid duplicate concurrent fetches for same chapter', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);

    const deferredNext = createDeferred<string>();

    mockGetNextChapter.mockImplementation(
      async (_novelId: number, position: number) =>
        position === initialChapter.position ? nextChapter : undefined,
    );
    mockFetchChapter.mockImplementation(
      async (_pluginId: string, path: string) => {
        if (path === nextChapter.path) {
          return deferredNext.promise;
        }

        return 'initial body';
      },
    );

    const { result } = renderHook(() => useFlatChapter(initialChapter));

    await waitFor(() => expect(result.current.loading).toBe(false));

    // The next chapter is prefetched once the current one is on screen.
    await waitFor(() =>
      expect(
        mockFetchChapter.mock.calls.filter(
          ([, path]) => path === nextChapter.path,
        ),
      ).toHaveLength(1),
    );

    const navPromise = result.current.getChapter(nextChapter);

    expect(
      mockFetchChapter.mock.calls.filter(
        ([, path]) => path === nextChapter.path,
      ),
    ).toHaveLength(1);

    await act(async () => {
      deferredNext.resolve('next body');
      await navPromise;
    });

    expect(result.current.chapter.id).toBe(nextChapter.id);
    expect(result.current.chapterText).toBe('SANITIZED:next body');
  });

  it('does not publish a chapter when a pending navigation is cancelled', async () => {
    const store = createStore();
    const deferredNext = createDeferred<string>();
    mockUseNovelActions.mockReturnValue(store.state);
    mockGetNextChapter.mockImplementation(
      async (_novelId: number, position: number) =>
        position === initialChapter.position ? nextChapter : undefined,
    );
    mockFetchChapter.mockImplementation(
      async (_pluginId: string, path: string) =>
        path === nextChapter.path ? deferredNext.promise : 'initial body',
    );

    const { result } = renderHook(() => useFlatChapter(initialChapter));
    await waitFor(() =>
      expect(result.current.nextChapter).toEqual(nextChapter),
    );

    let active = true;
    const navigation = result.current.navigateChapter('NEXT', () => active);
    active = false;

    await act(async () => {
      deferredNext.resolve('next body');
      await navigation;
    });

    expect(result.current.chapter.id).toBe(initialChapter.id);
    expect(result.current.chapterText).toBe('SANITIZED:initial body');
  });

  describe('infinite scrolling', () => {
    const thirdChapter = makeChapter(3, '1');

    beforeEach(() => {
      const following: Record<number, ReturnType<typeof makeChapter>> = {
        [initialChapter.position]: nextChapter,
        [nextChapter.position]: thirdChapter,
      };
      mockGetNextChapter.mockImplementation(
        async (_novelId: number, position: number) => following[position],
      );
      mockFetchChapter.mockImplementation(
        async (_pluginId: string, path: string) => `body of ${path}`,
      );
    });

    it('upgrades an appended preview in place after it becomes active', async () => {
      const pending = createDeferred<string>();
      const provider = jest
        .spyOn(translation, 'translateHtml')
        .mockResolvedValueOnce(bilingualHtml)
        .mockReturnValueOnce(pending.promise);
      mockUseTranslateSettings.mockReturnValue({
        ...readAheadSettings,
        downloadNextTranslation: false,
      });
      mockUseNovelActions.mockReturnValue(
        createStore({ 1: 'First', 2: 'Second', 3: 'Third' }).state,
      );
      try {
        const { result } = renderHook(() => useFlatChapter(initialChapter));
        await waitFor(() =>
          expect(result.current.chapterText).toBe(bilingualHtml),
        );
        const appended = await result.current.loadChapterAfter(1);
        expect(appended?.html).toBe('Second');
        const translated =
          '<p class="original-text">Second</p><p class="translated-text">الثاني</p>';
        await act(async () => {
          result.current.activateChapter(2);
          result.current.saveProgress(32, 2);
          pending.resolve(translated);
          expect(await appended?.translation).toBe(translated);
        });
        expect(result.current.chapterText).toBe(bilingualHtml);
        expect(result.current.getRebuildTarget()?.html).toBe(translated);
        expect(result.current.getRebuildTarget()?.chapter.progress).toBe(32);
      } finally {
        provider.mockRestore();
      }
    });

    it('keeps cached dual text through chapter swaps, infinite scroll and rebuilds', async () => {
      const store = createStore({ 1: 'First', 2: 'Second', 3: 'Third' });
      mockUseNovelActions.mockReturnValue(store.state);
      mockUseTranslateSettings.mockReturnValue({
        ...initialTranslateSettings,
        translateEnabled: true,
        translateTargetLanguage: 'ar',
        translateMode: 'dual',
      });
      mockSanitizeChapterText.mockImplementation(
        (_plugin, _novel, _chapter, html) => html,
      );
      const dual = (text: string) =>
        '<p class="original-text">' +
        text +
        '</p><p class="translated-text">مرحبا</p>';
      jest.mocked(NativeFile.exists).mockResolvedValue(true);
      jest
        .mocked(NativeFile.readFile)
        .mockResolvedValueOnce(dual('First'))
        .mockResolvedValueOnce(dual('Second'))
        .mockResolvedValueOnce(dual('Third'));
      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() =>
        expect(result.current.nextChapter).toEqual(nextChapter),
      );
      expect(result.current.chapterText).toBe(dual('First'));
      await act(async () => {
        expect((await result.current.navigateChapter('NEXT'))?.html).toBe(
          dual('Second'),
        );
      });
      await act(async () => {
        expect(
          (await result.current.loadChapterAfter(nextChapter.id))?.html,
        ).toBe(dual('Third'));
        result.current.activateChapter(thirdChapter.id);
      });
      expect(result.current.getRebuildTarget()?.html).toBe(dual('Third'));
      expect(store.chapterTextCache.read(3)).toBe('Third');
      expect(mockFetchChapter).not.toHaveBeenCalled();
    });

    it('appends the following chapters and makes them current without rebuilding the document', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));

      await expect(
        result.current.loadChapterAfter(initialChapter.id),
      ).resolves.toEqual({
        chapter: nextChapter,
        html: `SANITIZED:body of ${nextChapter.path}`,
      });

      act(() => result.current.activateChapter(nextChapter.id));

      expect(result.current.chapter).toEqual(nextChapter);
      expect(result.current.documentChapter).toEqual(initialChapter);
      expect(result.current.chapterText).toBe(
        `SANITIZED:body of ${initialChapter.path}`,
      );
      // The header and footer navigation follow the chapter being read.
      await waitFor(() =>
        expect(result.current.nextChapter).toEqual(thirdChapter),
      );

      await expect(
        result.current.loadChapterAfter(nextChapter.id),
      ).resolves.toMatchObject({ chapter: thirdChapter });
      await expect(
        result.current.loadChapterAfter(thirdChapter.id),
      ).resolves.toBeNull();
    });

    it('rebuilds the document from the chapter being read at its live progress', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.getRebuildTarget()).toEqual({
        chapter: initialChapter,
        html: `SANITIZED:body of ${initialChapter.path}`,
      });

      await act(async () => {
        await result.current.loadChapterAfter(initialChapter.id);
      });
      act(() => {
        result.current.saveProgress(100, initialChapter.id);
        result.current.activateChapter(nextChapter.id);
        result.current.saveProgress(40, nextChapter.id);
      });

      expect(result.current.getRebuildTarget()).toEqual({
        chapter: { ...nextChapter, progress: 40 },
        html: `SANITIZED:body of ${nextChapter.path}`,
      });
    });

    it('rebuilds at the latest position after scrolling back', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => {
        await result.current.loadChapterAfter(initialChapter.id);
      });
      act(() => {
        result.current.activateChapter(nextChapter.id);
        result.current.saveProgress(80, nextChapter.id);
        result.current.saveProgress(30, nextChapter.id);
      });

      expect(result.current.getRebuildTarget()?.chapter.progress).toBe(30);
    });

    it('keeps the position for rebuilds in incognito mode without saving it', async () => {
      mockUseLibrarySettings.mockReturnValue({ incognitoMode: true });
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => {
        await result.current.loadChapterAfter(initialChapter.id);
      });
      act(() => {
        result.current.saveProgress(100, initialChapter.id);
        result.current.activateChapter(nextChapter.id);
        result.current.saveProgress(40, nextChapter.id);
      });

      expect(result.current.getRebuildTarget()?.chapter).toEqual({
        ...nextChapter,
        progress: 40,
      });
      expect(store.state.updateChapterProgress).not.toHaveBeenCalled();
      expect(store.state.markChapterRead).not.toHaveBeenCalled();
    });

    it('pulls in the next source page when the last loaded chapter ends its page', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);
      const nextPageChapter = makeChapter(4, '2');
      mockGetNextChapter.mockResolvedValue(undefined);
      mockGetChapterCount.mockResolvedValue(0);
      mockFetchPage.mockImplementation(async () => {
        mockGetNextChapter.mockResolvedValue(nextPageChapter);
        return { chapters: [{ name: nextPageChapter.name }] };
      });

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));

      await expect(
        result.current.loadChapterAfter(initialChapter.id),
      ).resolves.toMatchObject({ chapter: nextPageChapter });
      expect(mockFetchPage).toHaveBeenCalledWith(
        novel.pluginId,
        novel.path,
        '2',
      );
    });

    it('rejects when the next source page cannot be fetched so the reader can offer a retry', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);
      mockGetNextChapter.mockResolvedValue(undefined);
      mockGetChapterCount.mockResolvedValue(0);
      mockFetchPage.mockRejectedValue(new Error('offline'));

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));

      await expect(
        result.current.loadChapterAfter(initialChapter.id),
      ).rejects.toThrow('offline');
      expect(mockInsertChapters).not.toHaveBeenCalled();
    });

    it('drops progress the page reports for a chapter navigated away from', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() =>
        expect(result.current.nextChapter).toEqual(nextChapter),
      );
      await act(async () => {
        await result.current.navigateChapter('NEXT');
      });
      expect(result.current.documentChapter).toEqual(nextChapter);

      act(() => {
        // The page outlives a chapter, so a late save of the previous one can
        // still arrive after the next one was swapped in.
        result.current.saveProgress(90, initialChapter.id);
        result.current.saveProgress(20, nextChapter.id);
      });

      expect(store.state.updateChapterProgress).not.toHaveBeenCalledWith(
        initialChapter.id,
        90,
      );
      expect(store.state.updateChapterProgress).toHaveBeenCalledWith(
        nextChapter.id,
        20,
      );
    });

    it('saves progress and marks read the chapter the reader reports, not the current one', async () => {
      const store = createStore();
      mockUseNovelActions.mockReturnValue(store.state);

      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => {
        await result.current.loadChapterAfter(initialChapter.id);
      });

      act(() => {
        result.current.saveProgress(100, nextChapter.id);
        // A late report from a document that has since been replaced.
        result.current.saveProgress(100, 99);
        result.current.activateChapter(99);
      });

      expect(store.state.updateChapterProgress).toHaveBeenCalledTimes(1);
      expect(store.state.updateChapterProgress).toHaveBeenCalledWith(
        nextChapter.id,
        100,
      );
      expect(store.state.markChapterRead).toHaveBeenCalledWith(nextChapter.id);
      expect(mockParseChapterNumber).toHaveBeenCalledWith(
        novel.name,
        nextChapter.name,
      );
      expect(result.current.chapter).toEqual(initialChapter);
    });
  });

  it('handles volume and Page Up/Down keys in scrolling mode and respects invertVolumeButtons', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    const mockInjectJavaScript = jest.fn();

    const { result, rerender } = renderHook(() =>
      useChapter(
        { current: { injectJavaScript: mockInjectJavaScript } as any },
        initialChapter,
        novel,
      ),
    );

    await waitFor(() =>
      expect(result.current.chapterContext.loading).toBe(false),
    );

    const volumeUpCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'VolumeUp');
    const volumeDownCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'VolumeDown');
    const pageUpCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'PageUp');
    const pageDownCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'PageDown');

    expect(volumeUpCall).toBeDefined();
    expect(volumeDownCall).toBeDefined();
    expect(pageUpCall).toBeDefined();
    expect(pageDownCall).toBeDefined();

    // Default scroll mode: VolumeUp scrolls up (-100), VolumeDown scrolls down (+100)
    volumeUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: -100,'),
    );
    expect(mockInjectJavaScript).not.toHaveBeenLastCalledWith(
      expect.stringContaining('pageReader.movePage'),
    );

    volumeDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: 100,'),
    );
    expect(mockInjectJavaScript).not.toHaveBeenLastCalledWith(
      expect.stringContaining('pageReader.movePage'),
    );

    pageUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: -100,'),
    );
    pageDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: 100,'),
    );

    // Inverted scroll mode: VolumeUp scrolls down (+100), VolumeDown scrolls up (-100);
    // PageUp/PageDown stay uninverted.
    mockUseChapterGeneralSettings.mockReturnValue({
      autoScroll: false,
      autoScrollInterval: 1,
      autoScrollOffset: 100,
      useVolumeButtons: true,
      volumeButtonsOffset: 100,
      pageReader: false,
      invertVolumeButtons: true,
      pageReaderDisableAnimation: false,
    });
    rerender({});

    volumeUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: 100,'),
    );

    volumeDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: -100,'),
    );

    pageUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: -100,'),
    );
    pageDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy({top: 100,'),
    );
  });

  it('leaves the volume buttons to the reader in front', async () => {
    mockUseNovelActions.mockReturnValue(createStore().state);
    mockUseChapterGeneralSettings.mockReturnValue({
      ...mockUseChapterGeneralSettings(),
      useVolumeButtons: true,
    });
    const setActive = NativeVolumeButtonListener.setActive as jest.Mock;
    const mockInjectJavaScript = jest.fn();
    const { result: firstReader, rerender: rerenderFirst } = renderHook(() =>
      useChapter(
        { current: { injectJavaScript: mockInjectJavaScript } as any },
        initialChapter,
        novel,
      ),
    );
    await waitFor(() =>
      expect(firstReader.current.chapterContext.loading).toBe(false),
    );
    expect(setActive).toHaveBeenLastCalledWith(true);
    const volumeUp = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'VolumeUp')[1];

    // A novel link covers the first reader, and the linked novel opens a
    // chapter in a second reader.
    mockIsFocused = false;
    rerenderFirst({});
    expect(setActive).toHaveBeenLastCalledWith(false);
    mockIsFocused = true;
    const { result: secondReader, unmount: closeSecond } = renderHook(() =>
      useChapter({ current: null }, nextChapter, novel),
    );
    await waitFor(() =>
      expect(secondReader.current.chapterContext.loading).toBe(false),
    );

    volumeUp();
    expect(mockInjectJavaScript).not.toHaveBeenCalledWith(
      expect.stringContaining('window.scrollBy'),
    );

    // Back focuses the first reader before the second one unmounts.
    rerenderFirst({});
    closeSecond();
    expect(setActive).toHaveBeenLastCalledWith(true);
  });

  it('stops auto-scrolling while another screen covers the reader', async () => {
    jest.useFakeTimers();
    try {
      mockUseNovelActions.mockReturnValue(createStore().state);
      mockUseChapterGeneralSettings.mockReturnValue({
        ...mockUseChapterGeneralSettings(),
        autoScroll: true,
      });
      const mockInjectJavaScript = jest.fn();
      const { result, rerender } = renderHook(() =>
        useChapter(
          { current: { injectJavaScript: mockInjectJavaScript } as any },
          initialChapter,
          novel,
        ),
      );
      await waitFor(() =>
        expect(result.current.chapterContext.loading).toBe(false),
      );
      act(() => jest.advanceTimersByTime(1000));
      expect(mockInjectJavaScript).toHaveBeenCalledWith(
        expect.stringContaining('window.scrollBy'),
      );

      mockIsFocused = false;
      rerender({});
      mockInjectJavaScript.mockClear();
      act(() => jest.advanceTimersByTime(3000));

      expect(mockInjectJavaScript).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('turns pages and respects invertVolumeButtons in paged mode', async () => {
    const store = createStore();
    mockUseNovelActions.mockReturnValue(store.state);
    mockUseChapterGeneralSettings.mockReturnValue({
      autoScroll: false,
      autoScrollInterval: 1,
      autoScrollOffset: 100,
      useVolumeButtons: true,
      volumeButtonsOffset: 100,
      pageReader: true,
      invertVolumeButtons: false,
      pageReaderDisableAnimation: false,
    });
    const mockInjectJavaScript = jest.fn();

    const { result, rerender } = renderHook(() =>
      useChapter(
        { current: { injectJavaScript: mockInjectJavaScript } as any },
        initialChapter,
        novel,
      ),
    );

    await waitFor(() =>
      expect(result.current.chapterContext.loading).toBe(false),
    );

    const volumeUpCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'VolumeUp');
    const volumeDownCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'VolumeDown');
    const pageUpCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'PageUp');
    const pageDownCall = (
      NativeVolumeButtonListener.addListener as jest.Mock
    ).mock.calls.find(([event]) => event === 'PageDown');

    expect(volumeUpCall).toBeDefined();
    expect(volumeDownCall).toBeDefined();
    expect(pageUpCall).toBeDefined();
    expect(pageDownCall).toBeDefined();

    // Default paged mode: VolumeUp moves -1, VolumeDown moves +1
    volumeUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) - 1)',
      ),
    );
    expect(mockInjectJavaScript).not.toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy'),
    );

    volumeDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) + 1)',
      ),
    );
    expect(mockInjectJavaScript).not.toHaveBeenLastCalledWith(
      expect.stringContaining('window.scrollBy'),
    );

    // Inverted paged mode: VolumeUp moves +1, VolumeDown moves -1;
    // PageUp/PageDown stay uninverted.
    mockUseChapterGeneralSettings.mockReturnValue({
      autoScroll: false,
      autoScrollInterval: 1,
      autoScrollOffset: 100,
      useVolumeButtons: true,
      volumeButtonsOffset: 100,
      pageReader: true,
      invertVolumeButtons: true,
      pageReaderDisableAnimation: false,
    });
    rerender({});

    volumeUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) + 1)',
      ),
    );

    volumeDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) - 1)',
      ),
    );

    pageUpCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) - 1)',
      ),
    );
    pageDownCall[1]();
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'window.pageReader.movePage((window.pageReader.page?.val ?? 0) + 1)',
      ),
    );
  });

  it('shows the original immediately on a Google Free restriction without writing a false translation', async () => {
    const original = '<p>Keep this text</p>';
    const store = createStore({ [initialChapter.id]: original });
    mockUseNovelActions.mockReturnValue(store.state);
    mockUseTranslateSettings.mockReturnValue({
      ...initialTranslateSettings,
      translateEnabled: true,
      translateTargetLanguage: 'ar',
      translateMode: 'dual',
    });
    const network = jest
      .spyOn(global, 'fetch')
      .mockReset()
      .mockResolvedValue({
        ok: false,
        status: 429,
        headers: { get: () => '3600' },
      } as unknown as Response);
    try {
      const { result } = renderHook(() => useFlatChapter(initialChapter));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.chapterText).toBe(original);
      expect(result.current.getRebuildTarget()?.html).toBe(original);
      expect(showToast).toHaveBeenCalledWith(
        expect.stringContaining('Google Free paused'),
      );
      expect(NativeFile.writeFile).not.toHaveBeenCalled();
      expect(network).toHaveBeenCalledTimes(1);
    } finally {
      network.mockRestore();
    }
  });
});
