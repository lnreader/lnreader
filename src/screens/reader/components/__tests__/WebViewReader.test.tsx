import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as Linking from 'expo-linking';
import * as customCode from '@utils/customCode';
import { act, render } from '@test-utils';
import type { ChapterInfo, NovelInfo } from '@database/types';
import {
  clearRecentNonFatalErrors,
  getRecentNonFatalErrors,
} from '@services/crashLogs/recentErrors';
import WebViewReader, { CHAPTER_SWAP_TIMEOUT_MS } from '../WebViewReader';

type WebViewProps = {
  source: { html: string; baseUrl?: string };
  onLoadEnd(): void;
  onMessage(event: { nativeEvent: { data: string } }): void;
  onShouldStartLoadWithRequest(request: { url: string }): boolean;
  onOpenWindow(event: { nativeEvent: { targetUrl: string } }): void;
  onRenderProcessGone(): void;
  onContentProcessDidTerminate(): void;
};

const mockInjectJavaScript = jest.fn();
const mockWebView: { props?: WebViewProps } = {};

jest.mock('react-native-webview', () => {
  const ReactMock = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: ReactMock.forwardRef((props: WebViewProps, ref) => {
      ReactMock.useImperativeHandle(ref, () => ({
        injectJavaScript: mockInjectJavaScript,
      }));
      mockWebView.props = props;
      return null;
    }),
  };
});

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter', () => ({
  __esModule: true,
  default: class {
    addListener() {
      return { remove: jest.fn() };
    }
  },
}));

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const mockTheme = {
  primary: '#6750a4',
  onPrimary: '#ffffff',
  secondary: '#625b71',
  tertiary: '#7d5260',
  onTertiary: '#ffffff',
  onSecondary: '#ffffff',
  surface: '#fffbfe',
  onSurface: '#1d1b20',
  surfaceVariant: '#e7e0ec',
  onSurfaceVariant: '#49454f',
  outline: '#79747e',
  outlineVariant: '#cac4d0',
  rippleColor: 'rgba(0,0,0,0.1)',
};

jest.mock('@hooks/persisted/useTheme', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  useTheme: () => mockTheme,
}));

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({ reduceAppAnimations: false }),
  useTranslateSettings: () => mockTranslation,
  useTheme: () => mockTheme,
}));

const defaultTranslation = {
  translateEnabled: false,
  translateMode: 'dual',
  translateColor: 'inherit',
  translateTargetLanguage: 'ar',
  translateTextAlign: 'origin',
  translateItalic: false,
  translateUnderline: false,
};
const mockTranslation = { ...defaultTranslation };
const mockInstalledPlugins: { id: string; customJS?: string }[] = [];
let mockStoredReaderSettings: Record<string, unknown> | undefined;

jest.mock('@utils/mmkv/mmkv', () => ({
  getMMKVObject: (key: string) => {
    if (key === 'INSTALL_PLUGINS') {
      return mockInstalledPlugins;
    }
    if (key === 'CHAPTER_READER_SETTINGS') {
      return mockStoredReaderSettings;
    }
    return undefined;
  },
  MMKVStorage: {
    addOnValueChangedListener: () => ({ remove: jest.fn() }),
  },
}));

jest.mock('@plugins/pluginManager', () => {
  const plugin = {
    id: 'demo',
    site: 'https://demo.example/',
    lang: 'English',
    imageRequestInit: { headers: {} },
  };
  return {
    INSTALLED_PLUGINS_KEY: 'INSTALL_PLUGINS',
    getPlugin: () => plugin,
  };
});

const mockTtsCommand = jest.fn();
jest.mock('../../hooks/useTtsSession', () => {
  const session = {
    command: (command: string) => mockTtsCommand(command),
    cancelSleepTimer: jest.fn(),
    loadQueue: jest.fn(),
    loadAndPlay: jest.fn(),
    progress: { index: 0, total: 0 },
    seekTo: jest.fn(),
    state: 'idle',
    setSleepTimer: jest.fn(),
    sleepTimer: { active: false, expired: false },
    updateSettings: jest.fn(),
  };
  return { useTtsSession: () => session };
});

jest.mock('../Hooks/useTextModifications', () => ({
  __esModule: true,
  default: (html: string) => ({
    html,
    pendingTextAction: null,
    replacementText: '',
    setReplacementText: jest.fn(),
    confirmTextAction: jest.fn(),
    dismissTextAction: jest.fn(),
    eventTextAction: jest.fn(),
  }),
}));

jest.mock('../../utils/sanitizeChapterText', () => ({
  isChapterRefreshUrl: () => false,
  isPluginIssueReportUrl: () => false,
}));

const mockOpenNovel = jest.fn((_url: string) => false);
jest.mock('../../hooks/useNovelLinkNavigation', () => ({
  __esModule: true,
  default: () => mockOpenNovel,
}));

jest.mock('expo-linking', () => ({
  openURL: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../utils/ttsQueue', () => ({
  ...jest.requireActual('../../utils/ttsQueue'),
  buildTtsQueueFromHtml: () => [],
}));

jest.mock('../TtsSleepTimerDialog', () => ({
  __esModule: true,
  default: () => null,
}));

const mockSaveProgress = jest.fn();
let mockContext: Record<string, unknown>;
jest.mock('../../ChapterContext', () => ({
  useChapterContext: () => mockContext,
}));

const novel = { id: 1, name: 'Novel', pluginId: 'demo' } as NovelInfo;
const webViewRef = { current: null };
const mockHidden = { current: true };
const mockSearchVisible = { current: false };

const makeChapter = (id: number, isDownloaded = false) =>
  ({
    id,
    novelId: 1,
    name: `Chapter ${id}`,
    path: `/chapter-${id}`,
    progress: 0,
    isDownloaded,
  }) as ChapterInfo;

const setContext = (chapter: ChapterInfo, chapterText: string) => {
  mockContext = {
    novel,
    chapter,
    documentChapter: chapter,
    chapterText,
    webViewRef,
    navigateChapter: jest.fn(),
    saveProgress: mockSaveProgress,
    activateChapter: jest.fn(),
    loadChapterAfter: jest.fn(),
    getRebuildTarget: () => undefined,
    dropChapters: jest.fn(),
    nextChapter: undefined,
    prevChapter: undefined,
    onUserInteraction: jest.fn(),
    isTTSReadingRef: { current: false },
    refetch: jest.fn(),
  };
};

// The shared providers wait for safe-area insets that never arrive in tests.
const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <>{children}</>
);

// Fresh props every time: the context is mocked, so `memo` would otherwise
// skip rendering the new chapter.
const ui = () => (
  <WebViewReader
    hiddenRef={mockHidden}
    searchVisibleRef={mockSearchVisible}
    onPress={jest.fn()}
    onSearchResult={jest.fn()}
    searchTextRef={{ current: '' }}
  />
);

const sendMessage = (event: object) =>
  mockWebView.props!.onMessage({
    nativeEvent: { data: JSON.stringify(event) },
  });

const post = (event: object) => act(() => sendMessage(event));

const postAsync = (event: object) => act(async () => sendMessage(event));

const injected = () =>
  mockInjectJavaScript.mock.calls.map(([script]) => script as string);

const renderLoadedReader = (chapter = makeChapter(1)) => {
  setContext(chapter, '<p>First chapter</p>');
  const view = render(ui(), { wrapper: TestWrapper });
  act(() => mockWebView.props!.onLoadEnd());
  mockInjectJavaScript.mockClear();
  return view;
};

const goToChapter = (
  view: ReturnType<typeof render>,
  chapter: ChapterInfo,
  html: string,
) => {
  setContext(chapter, html);
  view.rerender(ui());
};

describe('WebViewReader chapter changes', () => {
  it('accepts only the previewed neighbour and ignores duplicate swipes during navigation', async () => {
    const view = renderLoadedReader();
    const navigate = jest.fn().mockResolvedValue(undefined);
    mockContext = {
      ...mockContext,
      nextChapter: makeChapter(2, true),
      prevChapter: makeChapter(4, true),
      navigateChapter: navigate,
    };
    view.rerender(ui());
    post({ type: 'next', chapterId: 1, targetId: 3 });
    post({ type: 'prev', chapterId: 3, targetId: 4 });
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => {
      sendMessage({ type: 'next', chapterId: 1, targetId: 2 });
      sendMessage({ type: 'next', chapterId: 1, targetId: 2 });
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('NEXT');
    await postAsync({ type: 'prev', chapterId: 1, targetId: 4 });
    expect(navigate).toHaveBeenLastCalledWith('PREV');
  });

  beforeEach(() => {
    Object.assign(mockTranslation, defaultTranslation);
    mockInstalledPlugins.length = 0;
    mockStoredReaderSettings = undefined;
    clearRecentNonFatalErrors();
  });

  afterEach(() => {
    mockStoredReaderSettings = undefined;
    clearRecentNonFatalErrors();
  });

  it('updates translation appearance live, with dual-only emphasis and independent alignment', () => {
    Object.assign(mockTranslation, {
      translateEnabled: true,
      translateItalic: true,
      translateUnderline: true,
      translateColor: '#abcdef',
    });
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    expect(source.html).toContain('"translationLanguage":"ar"');
    expect(source.html).toContain('color: #abcdef !important');
    expect(source.html).toContain('font-style: italic !important');
    expect(source.html).toContain('text-decoration: underline !important');
    mockTranslation.translateTextAlign = 'left';
    view.rerender(ui());
    expect(injected().at(-1)).toContain('text-align: left !important');
    mockTranslation.translateMode = 'translated';
    view.rerender(ui());
    const script = injected().at(-1);
    expect(script).toContain('setTranslationStyle');
    expect(script).toContain('.original-text { display: none');
    expect(script).toContain('color: var(--readerSettings-textColor)');
    expect(script).not.toContain('#abcdef');
    expect(script).not.toContain('italic');
    expect(script).not.toContain('underline');
    expect(mockWebView.props!.source).toBe(source);
    expect(injected().some(code => code.includes('setChapter('))).toBe(false);
  });

  it('keeps custom snippets and dual-text styles on swaps and continuous append', async () => {
    mockTranslation.translateEnabled = true;
    const css = '.translated-text { padding: 4px; }';
    const js = "html = html.replace('Hello', 'Welcome');";
    mockStoredReaderSettings = {
      codeSnippetsCSS: [
        { active: true, name: 'Styling', lang: 'css', code: css },
      ],
      codeSnippetsJS: [
        { active: true, name: 'Greeting', lang: 'js', code: js },
      ],
    };
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    expect(source.html).toContain(css);
    expect(source.html).toContain(js);
    expect(source.html).toContain('id="ln-translation-css"');
    expect(source.html).not.toContain('.translated-text { display: none');
    const html =
      '<p class="original-text">Hello</p><p class="translated-text">مرحبا</p>';
    goToChapter(view, makeChapter(2), html);
    expect(
      injected().some(
        code =>
          code.includes('window.reader.setChapter(') && code.includes('مرحبا'),
      ),
    ).toBe(true);
    mockContext = {
      ...mockContext,
      loadChapterAfter: jest
        .fn()
        .mockResolvedValue({ chapter: makeChapter(3), html }),
    };
    view.rerender(ui());
    await postAsync({ type: 'continuous-next', chapterId: 2 });
    expect(
      injected().some(
        code =>
          code.includes('window.continuousScroll?.append(') &&
          code.includes('مرحبا'),
      ),
    ).toBe(true);
    expect(mockWebView.props!.source).toBe(source);
  });

  it('upgrades original and appended text without replacing the page or navigating', async () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    const html =
      '<p class="original-text">First chapter</p><p class="translated-text">الأول</p>';
    mockContext = {
      ...mockContext,
      chapterText: html,
      loadChapterAfter: jest.fn().mockResolvedValue({
        chapter: makeChapter(2),
        html: 'Second',
        translation: Promise.resolve('الثاني'),
      }),
    };
    view.rerender(ui());
    await postAsync({ type: 'continuous-next', chapterId: 1 });
    const scripts = injected().join('\n');
    expect(scripts).toContain('replaceTranslation?.(1,');
    expect(scripts).toContain('الأول');
    expect(scripts).toContain('replaceTranslation?.(2,');
    expect(scripts).toContain('الثاني');
    expect(scripts).not.toContain('window.reader.setChapter(');
    expect(mockWebView.props!.source).toBe(source);
  });

  it('upgrades a ready preview while its images are still loading', () => {
    setContext(makeChapter(1), '<p>First</p><img src="slow.jpg">');
    const view = render(ui(), { wrapper: TestWrapper });
    const source = mockWebView.props!.source;
    post({ type: 'reader-ready', chapterId: 1 });
    mockContext = { ...mockContext, chapterText: '<p>الأول</p>' };
    view.rerender(ui());
    expect(injected().join('\n')).toContain('replaceTranslation?.(1,');
    expect(mockWebView.props!.source).toBe(source);
  });

  it('swaps the next chapter into the loaded page', () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    expect(source.html).toContain('First chapter');

    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');

    expect(mockWebView.props!.source).toBe(source);
    const swap = injected().find(script =>
      script.includes('window.reader.setChapter('),
    );
    expect(swap).toContain('Second chapter');
    expect(swap).toContain('"id":2');
  });

  it('replays neighbours as soon as the reader is ready, before images finish loading', () => {
    setContext(makeChapter(1), '<p>First</p><img src="slow.jpg">');
    const view = render(ui(), { wrapper: TestWrapper });
    mockContext = { ...mockContext, nextChapter: makeChapter(2) };
    view.rerender(ui());
    // Simulate a WebView that dropped every early injection.
    mockInjectJavaScript.mockClear();
    post({ type: 'reader-ready', chapterId: 99 });
    expect(injected()).toEqual([]);
    mockStoredReaderSettings = { textSize: 27 };
    post({ type: 'reader-ready', chapterId: 1 });
    expect(injected()[0]).toContain('setAdjacentChapters');
    expect(injected()[0]).toContain('"chapterId":1');
    expect(injected()[0]).toContain('"nextChapter":{"id":2');
    expect(injected()[0]).toContain('setTranslationStyle');
    expect(injected()[0]).toContain('"textSize":27');
    act(() => mockWebView.props!.onLoadEnd());
    expect(injected().at(-1)).toContain('"nextChapter":{"id":2');
  });

  it('restores already resolved neighbours in the swap itself, even for repeated chapter names', () => {
    const view = renderLoadedReader();
    setContext({ ...makeChapter(2), name: 'Chapter 1' }, '<p>Second</p>');
    mockContext = { ...mockContext, nextChapter: makeChapter(3) };
    view.rerender(ui());
    const swap = injected().find(script =>
      script.includes('window.reader.setChapter('),
    )!;
    expect(swap.indexOf('setAdjacentChapters')).toBeGreaterThan(
      swap.indexOf('setChapter('),
    );
    expect(swap).toContain('"chapterId":2,"nextChapter":{"id":3');
    post({ type: 'next' });
    expect(mockContext.navigateChapter).toHaveBeenCalledWith('NEXT');
  });

  it('acts on chapter-shown only for the chapter on screen', () => {
    const view = renderLoadedReader();
    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');
    goToChapter(view, makeChapter(3), '<p>Third chapter</p>');
    mockInjectJavaScript.mockClear();

    post({ type: 'chapter-shown', chapterId: 2 });
    expect(injected()).toEqual([]);

    post({ type: 'chapter-shown', chapterId: 3 });
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(1);
    expect(injected()[0]).toContain('reader.batteryLevel.val');
    expect(injected()[0]).toContain('setAdjacentChapters');
    expect(injected()[0]).toContain('setPlaybackState');
  });

  it('saves progress to the chapter the page names', () => {
    renderLoadedReader();

    post({ type: 'save', data: 90, chapterId: 1 });
    expect(mockSaveProgress).toHaveBeenCalledWith(90, 1);
  });

  it('reloads the page for plugins that ship custom.js', () => {
    mockInstalledPlugins.push({ id: 'demo', customJS: 'https://x/c.js' });
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;

    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');

    expect(mockWebView.props!.source).not.toBe(source);
    expect(mockWebView.props!.source.html).toContain('Second chapter');
    expect(injected().some(s => s.includes('setChapter('))).toBe(false);
  });

  it('reloads the page when the downloaded state changes', () => {
    const view = renderLoadedReader(makeChapter(1, true));
    expect(mockWebView.props!.source.baseUrl).toBeUndefined();

    goToChapter(view, makeChapter(2, false), '<p>Second chapter</p>');

    expect(mockWebView.props!.source.html).toContain('Second chapter');
    expect(mockWebView.props!.source.baseUrl).toBe('https://demo.example/');
  });

  it('reloads the page when the page reports a failed swap', () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');

    post({ type: 'chapter-swap-failed', chapterId: 2 });

    expect(mockWebView.props!.source).not.toBe(source);
    expect(mockWebView.props!.source.html).toContain('Second chapter');
  });

  it('reloads the page when a swap is never confirmed', () => {
    jest.useFakeTimers();
    try {
      const view = renderLoadedReader();
      const source = mockWebView.props!.source;
      goToChapter(view, makeChapter(2), '<p>Second chapter</p>');

      act(() => jest.advanceTimersByTime(CHAPTER_SWAP_TIMEOUT_MS));

      expect(mockWebView.props!.source).not.toBe(source);
      expect(mockWebView.props!.source.html).toContain('Second chapter');
    } finally {
      jest.useRealTimers();
    }
  });

  it('rebuilds the page when the system reclaims the render process', () => {
    renderLoadedReader();
    const source = mockWebView.props!.source;

    act(() => mockWebView.props!.onRenderProcessGone());

    expect(mockWebView.props!.source).not.toBe(source);
    expect(mockWebView.props!.source.html).toContain('First chapter');
  });

  it('rebuilds the page when the iOS content process terminates', () => {
    renderLoadedReader();
    const source = mockWebView.props!.source;

    act(() => mockWebView.props!.onContentProcessDidTerminate());

    expect(mockWebView.props!.source).not.toBe(source);
  });

  it('stops reloading a page that keeps losing its render process', () => {
    renderLoadedReader();
    clearRecentNonFatalErrors();
    const sources = new Set([mockWebView.props!.source]);

    for (let i = 0; i < 6; i++) {
      act(() => mockWebView.props!.onRenderProcessGone());
      sources.add(mockWebView.props!.source);
    }

    // The original page plus three rebuilds.
    expect(sources.size).toBe(4);
    expect(
      getRecentNonFatalErrors().some(entry =>
        entry.includes('Gave up reloading the reader'),
      ),
    ).toBe(true);
  });

  it('reloads when the chapter changes before the page has loaded', () => {
    setContext(makeChapter(1), '<p>First chapter</p>');
    const view = render(ui(), { wrapper: TestWrapper });
    const source = mockWebView.props!.source;

    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');

    expect(mockWebView.props!.source).not.toBe(source);
    expect(mockWebView.props!.source.html).toContain('Second chapter');
  });

  it('keeps the page when infinite scrolling makes another chapter current', () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;

    mockContext = { ...mockContext, chapter: makeChapter(2) };
    view.rerender(ui());

    expect(mockWebView.props!.source).toBe(source);
    expect(injected().some(s => s.includes('setChapter('))).toBe(false);
  });

  it('replaces the page when returning to its chapter after infinite scrolling moved on', () => {
    const view = renderLoadedReader();

    mockContext = { ...mockContext, chapter: makeChapter(2) };
    view.rerender(ui());
    goToChapter(view, makeChapter(1), '<p>First chapter</p>');

    expect(injected().some(s => s.includes('setChapter('))).toBe(true);
  });

  it('rebuilds the page from the chapter being read at its live progress', () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    const active = { ...makeChapter(3), progress: 40 };

    // Plugins that ship custom.js make any chapter change load a new page.
    mockInstalledPlugins.push({ id: 'demo', customJS: 'https://x/c.js' });
    goToChapter(view, makeChapter(2), '<p>Second chapter</p>');
    mockContext = {
      ...mockContext,
      getRebuildTarget: () => ({
        chapter: active,
        html: '<p>Third chapter</p>',
      }),
    };
    post({ type: 'chapter-swap-failed', chapterId: 2 });
    view.rerender(ui());

    const rebuilt = mockWebView.props!.source;
    expect(rebuilt).not.toBe(source);
    expect(rebuilt.html).toContain('Third chapter');
    expect(rebuilt.html).toContain('"progress":40');
    expect(rebuilt.html).not.toContain('Second chapter');
  });

  it('appends next chapter on continuous-next even when stored reader settings lack removeText and replaceText', async () => {
    mockStoredReaderSettings = { textSize: 16, tts: { rate: 1.2 } };
    const applySpy = jest.spyOn(customCode, 'applyTextModifications');
    const view = renderLoadedReader();
    const nextChapter = makeChapter(2);
    const loadChapterAfter = jest.fn().mockResolvedValue({
      chapter: nextChapter,
      html: '<p>Second chapter</p>',
    });
    mockContext = {
      ...mockContext,
      loadChapterAfter,
    };
    view.rerender(ui());

    await postAsync({ type: 'continuous-next', chapterId: 1 });

    expect(loadChapterAfter).toHaveBeenCalledWith(1);
    expect(applySpy).toHaveBeenCalledWith('<p>Second chapter</p>', [], {});
    expect(mockWebView.props!.source.html).toContain('"rate":1.2');
    expect(mockWebView.props!.source.html).toContain('"pitch":1');
    expect(mockWebView.props!.source.html).toContain('"scrollToTop":true');

    const scripts = injected();
    expect(
      scripts.some(
        script =>
          script.includes('window.continuousScroll?.append(') &&
          script.includes('Second chapter'),
      ),
    ).toBe(true);
    expect(
      scripts.some(script => script.includes('window.continuousScroll?.fail(')),
    ).toBe(false);
  });

  it('records a non-fatal crash log entry when continuous-next fails', async () => {
    const view = renderLoadedReader();
    const loadChapterAfter = jest
      .fn()
      .mockRejectedValue(
        new TypeError('Cannot convert undefined value to object'),
      );
    mockContext = {
      ...mockContext,
      loadChapterAfter,
    };
    view.rerender(ui());

    await act(async () => {
      mockWebView.props!.onMessage({
        nativeEvent: {
          data: JSON.stringify({ type: 'continuous-next', chapterId: 1 }),
        },
      });
    });

    expect(
      injected().some(script =>
        script.includes('window.continuousScroll?.fail('),
      ),
    ).toBe(true);
    const entries = getRecentNonFatalErrors();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toContain('(reader.infiniteScroll)');
    expect(entries[0]).toContain('Cannot convert undefined value to object');
  });
});

// Runs the seekbar wrapper from the reader page against a page state.
const seekbarClass = (pageReader: { hidden: { val: boolean } }): string => {
  const index = readFileSync(
    join(process.cwd(), 'assets/reader/js/index.js'),
    'utf8',
  );
  const toolWrapper = index.slice(
    index.indexOf('const ToolWrapper ='),
    index.indexOf('const ImageModal ='),
  );
  return runInNewContext(`${toolWrapper}; ToolWrapper().class();`, {
    reader: {
      ...pageReader,
      generalSettings: { val: { verticalSeekbar: false } },
    },
    van: { derive: (fn: () => boolean) => ({ val: fn() }) },
    div: (attributes: object) => attributes,
    Scrollbar: () => null,
  }).trim();
};

type MockTtsSession = {
  progress: { index: number; total: number };
  state: string;
};
const ttsSession = (
  jest.requireMock('../../hooks/useTtsSession') as {
    useTtsSession(): MockTtsSession;
  }
).useTtsSession();

const setTts = (
  view: ReturnType<typeof render>,
  update: Partial<MockTtsSession>,
) => {
  Object.assign(ttsSession, update);
  view.rerender(ui());
};

describe('WebViewReader speech progress', () => {
  beforeEach(() => {
    mockInstalledPlugins.length = 0;
    mockStoredReaderSettings = undefined;
    mockSaveProgress.mockClear();
  });

  afterEach(() => {
    Object.assign(ttsSession, {
      progress: { index: 0, total: 0 },
      state: 'idle',
    });
  });

  it.each(['loading', 'completed'])(
    'saves a chapter heard to its end as read once speech reaches %s',
    state => {
      const view = renderLoadedReader();
      setTts(view, { state: 'playing' });
      mockSaveProgress.mockClear();

      setTts(view, { state });
      expect(mockSaveProgress).toHaveBeenCalledTimes(1);
      expect(mockSaveProgress).toHaveBeenCalledWith(100);

      // A new `saveProgress` does not save the same speech state again.
      mockContext = { ...mockContext, saveProgress: jest.fn() };
      view.rerender(ui());
      expect(mockContext.saveProgress).not.toHaveBeenCalled();
      expect(mockSaveProgress).toHaveBeenCalledTimes(1);
    },
  );

  it('saves the share of the text spoken while speech plays', () => {
    const view = renderLoadedReader();
    // Paragraphs of 60, 20, 10 and 10 characters.
    post({
      type: 'tts-queue',
      data: {
        queue: ['a'.repeat(60), 'b'.repeat(20), 'c'.repeat(10), 'd'.repeat(10)],
      },
    });
    setTts(view, { progress: { index: 0, total: 4 } });
    expect(mockSaveProgress).not.toHaveBeenCalled();

    setTts(view, { state: 'playing' });
    setTts(view, { progress: { index: 1, total: 4 } });
    expect(mockSaveProgress).toHaveBeenLastCalledWith(80);

    setTts(view, { state: 'paused', progress: { index: 2, total: 4 } });
    expect(mockSaveProgress).toHaveBeenLastCalledWith(90);

    // Progress of a queue other than the one sent is not saved.
    setTts(view, { progress: { index: 3, total: 7 } });
    expect(mockSaveProgress).toHaveBeenCalledTimes(2);
  });
});

describe('WebViewReader page reload', () => {
  beforeEach(() => {
    mockInstalledPlugins.length = 0;
  });

  afterEach(() => {
    mockHidden.current = true;
    mockSearchVisible.current = false;
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'sends the controls state to a reloaded page (hidden %s, search %s)',
    (hidden, search) => {
      const view = renderLoadedReader();
      mockHidden.current = hidden;
      mockSearchVisible.current = search;
      const source = mockWebView.props!.source;

      goToChapter(view, makeChapter(2, true), '<p>Second chapter</p>');
      expect(mockWebView.props!.source).not.toBe(source);
      mockInjectJavaScript.mockClear();
      act(() => mockWebView.props!.onLoadEnd());

      const page = { reader: { hidden: { val: true } } };
      const chromeScripts = injected().filter(script =>
        script.includes('reader.hidden.val'),
      );
      expect(chromeScripts).toHaveLength(1);
      runInNewContext(chromeScripts[0], { window: page });
      expect(page.reader.hidden.val).toBe(hidden || search);
      expect(seekbarClass(page.reader)).toBe(
        hidden || search ? 'hidden horizontal' : 'horizontal',
      );
    },
  );
});

describe('WebViewReader links', () => {
  beforeEach(() => {
    mockInstalledPlugins.length = 0;
    mockOpenNovel.mockReset().mockReturnValue(false);
  });

  it('sends page messages, load requests, and new windows to novel navigation', () => {
    renderLoadedReader();
    mockOpenNovel.mockReturnValue(true);
    const url = 'https://royalroad.com/fiction/123';

    post({ type: 'link', data: { url } });

    expect(mockOpenNovel).toHaveBeenCalledWith(url);
    expect(mockWebView.props!.onShouldStartLoadWithRequest({ url })).toBe(
      false,
    );
    act(() =>
      mockWebView.props!.onOpenWindow({ nativeEvent: { targetUrl: url } }),
    );
    expect(mockOpenNovel).toHaveBeenCalledTimes(3);
  });

  it('stops speech only when a link opens a novel', () => {
    renderLoadedReader();
    mockTtsCommand.mockClear();

    post({
      type: 'link',
      data: { url: 'https://example.com/', target: '_blank' },
    });
    expect(mockTtsCommand).not.toHaveBeenCalled();

    mockOpenNovel.mockReturnValue(true);
    post({ type: 'link', data: { url: 'https://royalroad.com/fiction/123' } });
    expect(mockTtsCommand).toHaveBeenCalledWith('stop');
  });

  it('ignores a browser error for a link that no app can open', async () => {
    jest
      .mocked(Linking.openURL)
      .mockRejectedValueOnce(new Error('unsupported'));
    renderLoadedReader();

    await act(async () =>
      mockWebView.props!.onOpenWindow({
        nativeEvent: { targetUrl: 'unknown:example' },
      }),
    );

    expect(Linking.openURL).toHaveBeenCalledWith('unknown:example');
  });
});
