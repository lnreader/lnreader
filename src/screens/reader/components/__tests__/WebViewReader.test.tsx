import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as Linking from 'expo-linking';
import { act, render } from '@test-utils';
import type { ChapterInfo, NovelInfo } from '@database/types';
import {
  initialChapterReaderSettings,
  type ChapterReaderSettings,
} from '@hooks/persisted/useSettings';
import WebViewReader, { CHAPTER_SWAP_TIMEOUT_MS } from '../WebViewReader';

type WebViewProps = {
  source: { html: string; baseUrl?: string };
  onLoadEnd(): void;
  onMessage(event: { nativeEvent: { data: string } }): void;
  onShouldStartLoadWithRequest(request: { url: string }): boolean;
  onOpenWindow(event: { nativeEvent: { targetUrl: string } }): void;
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

let mockAppSettings: {
  reduceAppAnimations: boolean;
  ePaperOptimizations: boolean;
};
jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => mockAppSettings,
  useTheme: () => mockTheme,
}));

const mockInstalledPlugins: { id: string; customJS?: string }[] = [];
// `WebViewReader` reads reader settings from MMKV once, at mount, and keeps the
// same object in a ref. Set values before mount; after mount, replace the
// object and fire `mockMmkvListener`, or the listener sees no change.
let mockReaderSettings: ChapterReaderSettings;
let mockMmkvListener: ((key: string) => void) | undefined;

jest.mock('@utils/mmkv/mmkv', () => ({
  getMMKVObject: (key: string) => {
    if (key === 'INSTALL_PLUGINS') {
      return mockInstalledPlugins;
    }
    return key === 'CHAPTER_READER_SETTINGS' ? mockReaderSettings : undefined;
  },
  MMKVStorage: {
    addOnValueChangedListener: (listener: (key: string) => void) => {
      mockMmkvListener = listener;
      return { remove: jest.fn() };
    },
  },
}));

beforeEach(() => {
  // A bare `{ tts: {} }` would drop `removeText`/`replaceText`, which the
  // component uses without merging defaults.
  mockReaderSettings = { ...initialChapterReaderSettings, tts: {} };
  mockMmkvListener = undefined;
  mockTtsState = 'idle';
  mockAppSettings = { reduceAppAnimations: false, ePaperOptimizations: false };
});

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
let mockTtsState = 'idle';
jest.mock('../../hooks/useTtsSession', () => {
  // One object for every render: fresh mocks would re-run effects.
  const session = {
    get state() {
      return mockTtsState;
    },
    command: (command: string) => mockTtsCommand(command),
    cancelSleepTimer: jest.fn(),
    loadQueue: jest.fn(),
    loadAndPlay: jest.fn(),
    progress: { index: 0, total: 0 },
    seekTo: jest.fn(),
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
  } as ChapterInfo);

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

const post = (event: object) =>
  act(() => {
    mockWebView.props!.onMessage({
      nativeEvent: { data: JSON.stringify(event) },
    });
  });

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
  beforeEach(() => {
    mockInstalledPlugins.length = 0;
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

describe('WebViewReader floating TTS controller position', () => {
  const initialConfig = () => {
    const match = mockWebView.props!.source.html.match(
      /var initialReaderConfig = ([\s\S]*?)\s*<\/script>/,
    );
    return JSON.parse(match![1]);
  };

  // A plugin that ships custom.js reloads the page on every chapter.
  const forceReload = (view: ReturnType<typeof render>, id: number) =>
    goToChapter(view, makeChapter(id), `<p>Chapter ${id}</p>`);

  const move = (data: Record<string, unknown>) =>
    post({ type: 'tts-controller-moved', data });

  beforeEach(() => {
    mockInstalledPlugins.length = 0;
    mockInstalledPlugins.push({ id: 'demo', customJS: 'https://x/c.js' });
  });

  it('carries a saved position into the reloaded page when remember is on', () => {
    mockReaderSettings.tts = { rememberControllerPosition: true };
    const view = renderLoadedReader();

    move({ left: 100, top: 200, orientation: 'portrait' });
    expect(injected()).toContain(
      'window.reader?.setControllerPositions?.({"portrait":{"left":100,"top":200}}); true;',
    );

    forceReload(view, 2);
    expect(initialConfig().controllerPositions).toEqual({
      portrait: { left: 100, top: 200 },
    });
  });

  it('ignores moves when remember is off', () => {
    const view = renderLoadedReader();

    move({ left: 100, top: 200, orientation: 'portrait' });
    forceReload(view, 2);

    expect(injected().some(s => s.includes('setControllerPositions'))).toBe(
      false,
    );
    expect(initialConfig().controllerPositions).toBeNull();
  });

  it('ignores invalid move payloads', () => {
    mockReaderSettings.tts = { rememberControllerPosition: true };
    const view = renderLoadedReader();

    // NaN cannot be sent: JSON turns it into null, which the null case covers.
    move({ left: -1, top: 200, orientation: 'portrait' });
    move({ left: null, top: 200, orientation: 'portrait' });
    move({ left: '100', top: 200, orientation: 'portrait' });
    move({ left: 100, top: 200, orientation: 'sideways' });
    forceReload(view, 2);

    expect(initialConfig().controllerPositions).toEqual({});
  });

  it('starts with no saved position after a remount', () => {
    mockReaderSettings.tts = { rememberControllerPosition: true };
    let view = renderLoadedReader();
    move({ left: 100, top: 200, orientation: 'portrait' });
    forceReload(view, 2);
    expect(initialConfig().controllerPositions).toEqual({
      portrait: { left: 100, top: 200 },
    });
    view.unmount();

    view = renderLoadedReader();
    forceReload(view, 2);

    expect(initialConfig().controllerPositions).toEqual({});
  });

  describe('auto-advance reload', () => {
    const renderAutoAdvance = (advance: boolean) => {
      // Settings first: they are read once, at mount.
      mockReaderSettings.tts = {
        autoPageAdvance: true,
        controllerAutoFade: true,
      };
      const view = renderLoadedReader();
      if (advance) {
        // After mount, because `setContext` sets a bare `navigateChapter`.
        // One that never resolves keeps the transition in flight; a bare
        // `jest.fn()` resolves `undefined` and cancels it.
        mockContext = {
          ...mockContext,
          navigateChapter: jest.fn(() => new Promise(() => {})),
        };
        mockTtsState = 'loading';
        view.rerender(ui());
      }
      forceReload(view, 2);
    };

    it('starts the reloaded page faded during an auto-advance', () => {
      renderAutoAdvance(true);
      expect(initialConfig().controllerStartFaded).toBe(true);
    });

    it('does not start faded outside an auto-advance', () => {
      renderAutoAdvance(false);
      expect(initialConfig().controllerStartFaded).toBe(false);
    });
  });

  it('clears saved positions when remember is turned off', () => {
    mockReaderSettings.tts = { rememberControllerPosition: true };
    const view = renderLoadedReader();
    move({ left: 100, top: 200, orientation: 'portrait' });
    mockInjectJavaScript.mockClear();

    mockReaderSettings = {
      ...mockReaderSettings,
      tts: { rememberControllerPosition: false },
    };
    act(() => mockMmkvListener!('CHAPTER_READER_SETTINGS'));

    expect(injected()).toContain(
      'window.reader?.setControllerPositions?.({}); true;',
    );
    forceReload(view, 2);
    expect(initialConfig().controllerPositions).toBeNull();
  });
});

describe('WebViewReader reduce motion for the TTS controller', () => {
  const htmlClass = () =>
    mockWebView.props!.source.html.match(/<html[^>]*class="([^"]*)"/)![1];

  it.each(['reduceAppAnimations', 'ePaperOptimizations'] as const)(
    'marks the first page when %s is on',
    setting => {
      mockAppSettings = { ...mockAppSettings, [setting]: true };
      renderLoadedReader();

      expect(htmlClass()).toContain('tts-reduce-motion');
    },
  );

  it('leaves the class off by default', () => {
    renderLoadedReader();
    expect(htmlClass()).not.toContain('tts-reduce-motion');
  });

  it('toggles the class without reloading, and again on load', () => {
    const view = renderLoadedReader();
    const source = mockWebView.props!.source;
    const toggle =
      "document.documentElement.classList.toggle('tts-reduce-motion', true); true;";

    mockAppSettings = { ...mockAppSettings, reduceAppAnimations: true };
    view.rerender(ui());

    expect(mockWebView.props!.source).toBe(source);
    expect(injected()).toContain(toggle);

    mockInjectJavaScript.mockClear();
    act(() => mockWebView.props!.onLoadEnd());
    expect(injected()).toContain(toggle);
  });
});
