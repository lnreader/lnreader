import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import NovelScreen from '../NovelScreen';

const mockDownloadChapters = jest.fn();
const mockGetAllChapters = jest.fn();
const mockClearTranslations = jest.fn();
const mockUpdateChapterProgressByIds = jest.fn();
const mockGetPageChapterIds = jest.fn();
const mockUseNovelValue = jest.fn();
const mockUseNovelActions = jest.fn();
const mockGetNovelDownloadedChapters = jest.fn();
const mockGetPageChapters = jest.fn();
let mockSnackbarVisible = false;

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({
    defaultChapterSort: 'positionAsc',
    downloadNewChapters: false,
    refreshNovelMetadata: false,
  }),
  useTheme: () => ({
    primary: '#111',
    onSurface: '#222',
    background: '#333',
    onBackground: '#444',
    surface: '#555',
    surface2: '#666',
  }),
  useDownload: () => ({
    downloadChapters: mockDownloadChapters,
  }),
}));

jest.mock('../hooks/useNovelRefresh', () => ({
  useNovelRefresh: () => ({
    refresh: jest.fn(),
    updating: false,
  }),
}));

jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: {
    enqueue: jest.fn(),
  },
}));

jest.mock('@hooks', () => ({
  useBoolean: () => ({
    value: mockSnackbarVisible,
    setTrue: jest.fn(),
    setFalse: jest.fn(),
  }),
}));

jest.mock('../NovelContext', () => ({
  useNovelValue: (key: string) => mockUseNovelValue(key),
  useNovelActions: () => mockUseNovelActions(),
}));

jest.mock('@services/plugin/fetch', () => ({
  resolveUrl: jest.fn(() => 'https://example.com'),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

jest.mock('@services/translate/translationCache', () => ({
  clearNovelTranslationCache: (...args: unknown[]) =>
    mockClearTranslations(...args),
}));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));

jest.mock('@database/queries/ChapterQueries', () => ({
  getAllNovelChapters: (id: number) => mockGetAllChapters(id),
  getAllUndownloadedAndUnreadChapters: jest.fn().mockResolvedValue([]),
  getAllUndownloadedChapters: jest.fn().mockResolvedValue([]),
  getChaptersByIds: jest.fn().mockResolvedValue([]),
  getPageChapterIds: (...args: unknown[]) => mockGetPageChapterIds(...args),
  getPageChapters: (...args: unknown[]) => mockGetPageChapters(...args),
  getNovelDownloadedChapters: (...args: unknown[]) =>
    mockGetNovelDownloadedChapters(...args),
  updateChapterProgressByIds: (...args: unknown[]) =>
    mockUpdateChapterProgressByIds(...args),
}));

jest.mock('../../../database/queries/NovelQueries', () => ({
  pickCustomNovelCover: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../components/NovelAppbar', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return ({
    hideActions,
    downloadChapters,
    clearNovelTranslations,
  }: {
    hideActions?: boolean;
    downloadChapters: (amount: number) => void;
    clearNovelTranslations: () => void;
  }) =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(
        Text,
        { testID: 'novel-appbar' },
        hideActions ? 'appbar-actions-hidden' : 'appbar',
      ),
      React.createElement(Pressable, {
        testID: 'request-clear',
        onPress: clearNovelTranslations,
      }),
      React.createElement(Pressable, {
        testID: 'download-next-5',
        onPress: () => downloadChapters(5),
      }),
    );
});

jest.mock('../components/NovelScreenList', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');

  return {
    __esModule: true,
    default: ({ setSelected }: any) => {
      return React.createElement(
        View,
        null,
        React.createElement(
          Pressable,
          {
            testID: 'select-unread',
            onPress: () => setSelected([10]),
          },
          React.createElement(Text, null, 'select-unread'),
        ),
        React.createElement(
          Pressable,
          {
            testID: 'select-read',
            onPress: () => setSelected([11]),
          },
          React.createElement(Text, null, 'select-read'),
        ),
        React.createElement(
          Pressable,
          {
            testID: 'select-undownloaded',
            onPress: () => setSelected([12]),
          },
          React.createElement(Text, null, 'select-undownloaded'),
        ),
      );
    },
  };
});

jest.mock('../../../components/Actionbar/Actionbar', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');

  return {
    Actionbar: ({ active, actions }: any) => {
      if (!active) return null;

      return React.createElement(
        View,
        { testID: 'actionbar' },
        ...actions.map((action: any) =>
          React.createElement(
            Pressable,
            {
              key: action.icon,
              testID: `action-${action.icon}`,
              onPress: action.onPress,
            },
            React.createElement(Text, null, action.icon),
          ),
        ),
      );
    },
  };
});

jest.mock('@components', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    ConfirmationDialog: ({
      onConfirm,
      onDismiss,
    }: {
      onConfirm: () => void;
      onDismiss: () => void;
    }) =>
      React.createElement(
        View,
        null,
        React.createElement(Pressable, {
          testID: 'confirm-clear',
          onPress: onConfirm,
        }),
        React.createElement(Pressable, {
          testID: 'cancel-clear',
          onPress: onDismiss,
        }),
      ),
    SafeAreaView: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    EmptyView: ({
      description,
      actions,
    }: {
      description: string;
      actions?: { iconName: string; title: string; onPress: () => void }[];
    }) =>
      React.createElement(
        View,
        null,
        React.createElement(Text, null, description),
        ...(actions || []).map(action =>
          React.createElement(
            Pressable,
            {
              key: action.title,
              testID: `emptyview-action-${action.iconName}`,
              onPress: action.onPress,
            },
            React.createElement(Text, null, action.title),
          ),
        ),
      ),
  };
});

jest.mock('react-native-paper', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');

  const Portal: any = ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  Portal.Host = ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);

  return {
    Portal,
    Appbar: {
      Action: ({ icon, onPress }: any) =>
        React.createElement(
          Pressable,
          { testID: `appbar-action-${icon}`, onPress },
          React.createElement(Text, null, icon),
        ),
      Content: ({ title }: any) => React.createElement(Text, null, title),
    },
    Snackbar: ({ visible, children, action }: any) =>
      visible
        ? React.createElement(
            React.Fragment,
            null,
            children,
            React.createElement(
              Pressable,
              { testID: 'snackbar-action', onPress: action.onPress },
              React.createElement(Text, null, action.label),
            ),
          )
        : null,
  };
});

jest.mock('../components/SetCategoriesModal', () => () => null);

jest.mock('../components/JumpToChapterModal', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () =>
    React.createElement(Text, { testID: 'jump-to-chapter-modal' }, 'jump');
});

jest.mock('../components/EditInfoModal', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, { testID: 'edit-info-modal' }, 'edit');
});

jest.mock('../components/DownloadCustomChapterModal', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return ({ downloadChapters }: { downloadChapters: (n: number) => void }) =>
    React.createElement(
      Pressable,
      {
        testID: 'download-custom-modal',
        onPress: () => downloadChapters(1100),
      },
      React.createElement(Text, null, 'download-custom'),
    );
});

jest.mock('../components/LoadingAnimation/NovelScreenLoading', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () =>
    React.createElement(Text, { testID: 'novel-screen-loading' }, 'loading');
});

const baseNovel = {
  id: 7,
  path: '/novels/test',
  pluginId: 'plugin.test',
  name: 'Test Novel',
  inLibrary: false,
  totalPages: 1,
  isLocal: false,
};

const createStore = (overrides: Record<string, unknown> = {}) => {
  const state = {
    novel: baseNovel,
    chapters: [
      {
        id: 10,
        unread: true,
        isDownloaded: false,
        name: 'Chapter 10',
      },
      {
        id: 11,
        unread: false,
        isDownloaded: false,
        name: 'Chapter 11',
      },
      {
        id: 12,
        unread: true,
        isDownloaded: false,
        name: 'Chapter 12',
      },
    ],
    fetching: false,
    loading: false,
    error: undefined,
    novelSettings: {
      filter: [],
      excludedScanlators: [],
      sort: 'positionAsc',
    },
    pageIndex: 0,
    pages: ['1'],
    batchInformation: { batch: 0, total: 0, totalChapters: 0 },
    getNextChapterBatch: jest.fn(),
    loadUpToBatch: jest.fn(),
    setNovel: jest.fn(),
    bookmarkChapters: jest.fn(),
    markChaptersRead: jest.fn(),
    markChaptersUnreadAndResetProgress: jest.fn().mockResolvedValue(true),
    markPreviouschaptersRead: jest.fn(),
    markPreviousChaptersUnread: jest.fn(),
    refreshChapters: jest.fn(),
    deleteChapters: jest.fn(),
    ...overrides,
  };

  return {
    getState: () => state,
    subscribe: jest.fn(() => () => {}),
    state,
  };
};

const wireStoreSelectors = (store: ReturnType<typeof createStore>) => {
  mockUseNovelValue.mockImplementation(
    (key: keyof typeof store.state) => store.state[key],
  );
  mockUseNovelActions.mockReturnValue({
    setNovel: store.state.setNovel,
    bookmarkChapters: store.state.bookmarkChapters,
    markChaptersRead: store.state.markChaptersRead,
    markChaptersUnreadAndResetProgress:
      store.state.markChaptersUnreadAndResetProgress,
    markPreviouschaptersRead: store.state.markPreviouschaptersRead,
    markPreviousChaptersUnread: store.state.markPreviousChaptersUnread,
    deleteChapters: store.state.deleteChapters,
  });
};

const route = {
  params: {
    name: 'Route Novel',
    path: '/novels/test',
    pluginId: 'plugin.test',
    isLocal: false,
  },
};

const navigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
};

describe('NovelScreen (task 12 context boundary cutover)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetPageChapterIds.mockResolvedValue([]);
    mockSnackbarVisible = false;
  });

  it('requires confirmation to clear translations across all pages of this novel', async () => {
    wireStoreSelectors(createStore());
    mockGetAllChapters.mockResolvedValue([{ id: 10 }, { id: 201 }]);
    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );
    fireEvent.press(screen.getByTestId('request-clear'));
    fireEvent.press(screen.getByTestId('cancel-clear'));
    expect(mockGetAllChapters).not.toHaveBeenCalled();
    expect(mockClearTranslations).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('request-clear'));
    fireEvent.press(screen.getByTestId('confirm-clear'));
    await waitFor(() =>
      expect(mockClearTranslations).toHaveBeenCalledWith(baseNovel, [10, 201]),
    );
    expect(mockGetAllChapters).toHaveBeenCalledWith(baseNovel.id);
  });

  it('downloads the next undownloaded chapters of the open page, loaded or not', async () => {
    const store = createStore({
      novelSettings: {
        filter: ['not-read'],
        excludedScanlators: ['Group A'],
        sort: 'positionDesc',
      },
    });
    wireStoreSelectors(store);
    const next = [{ id: 1201, isDownloaded: false }];
    mockGetPageChapters.mockResolvedValue(next);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('download-next-5'));

    await waitFor(() =>
      expect(mockDownloadChapters).toHaveBeenCalledWith(baseNovel, next),
    );
    expect(mockGetPageChapters).toHaveBeenCalledWith(
      7,
      'positionDesc',
      ['not-downloaded', 'not-read'],
      '1',
      undefined,
      5,
      ['Group A'],
    );
  });

  it('downloads a custom amount of unread chapters beyond the loaded ones', async () => {
    const store = createStore();
    wireStoreSelectors(store);
    const next = Array.from({ length: 1100 }, (_, index) => ({
      id: index + 1,
      isDownloaded: false,
      unread: true,
    }));
    mockGetPageChapters.mockResolvedValue(next);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('download-custom-modal'));

    await waitFor(() =>
      expect(mockDownloadChapters).toHaveBeenCalledWith(baseNovel, next),
    );
    expect(mockGetPageChapters).toHaveBeenCalledWith(
      7,
      'positionAsc',
      ['not-downloaded', 'not-read'],
      '1',
      undefined,
      1100,
      [],
    );
  });

  it('deletes every downloaded chapter, not just the loaded ones, from the remove-from-library prompt', async () => {
    mockSnackbarVisible = true;
    const store = createStore();
    wireStoreSelectors(store);
    const downloadedIds = Array.from({ length: 1100 }, (_, index) => index + 1);
    mockGetNovelDownloadedChapters.mockResolvedValue(
      downloadedIds.map(id => ({ id, isDownloaded: true })),
    );

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('snackbar-action'));

    await waitFor(() =>
      expect(store.state.deleteChapters).toHaveBeenCalledWith(downloadedIds),
    );
    expect(mockGetNovelDownloadedChapters).toHaveBeenCalledWith(7);
  });

  it('uses novelStore action selectors for selected unread workflow', () => {
    const store = createStore();
    wireStoreSelectors(store);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('select-unread'));
    fireEvent.press(screen.getByTestId('action-check'));

    expect(store.state.markChaptersRead).toHaveBeenCalledTimes(1);
  });

  it('selects chapter ids beyond the loaded chapter batch', async () => {
    const store = createStore();
    wireStoreSelectors(store);
    mockGetPageChapterIds.mockResolvedValue(
      Array.from({ length: 1001 }, (_, index) => index + 1),
    );

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('select-unread'));
    fireEvent.press(screen.getByTestId('appbar-action-select-all'));

    expect(await screen.findByText('1001')).toBeOnTheScreen();
    expect(mockGetPageChapterIds).toHaveBeenCalledWith(7, [], '1', []);

    fireEvent.press(screen.getByTestId('action-check'));
    expect(store.state.markChaptersRead).toHaveBeenCalledWith(
      Array.from({ length: 1001 }, (_, index) => index + 1),
    );
  });

  it('uses the atomic unread and progress-reset workflow', () => {
    const store = createStore();
    wireStoreSelectors(store);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    fireEvent.press(screen.getByTestId('select-read'));
    fireEvent.press(screen.getByTestId('action-check-outline'));

    expect(
      store.state.markChaptersUnreadAndResetProgress,
    ).toHaveBeenCalledTimes(1);
    expect(mockUpdateChapterProgressByIds).not.toHaveBeenCalled();
  });

  it('shows the not-found error view with back action and hidden appbar actions', () => {
    const store = createStore({
      novel: undefined,
      loading: false,
      error: 'Novel not found on the source',
    });
    wireStoreSelectors(store);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    expect(screen.getByText('Novel not found on the source')).toBeTruthy();
    expect(screen.getByTestId('novel-appbar')).toHaveTextContent(
      'appbar-actions-hidden',
    );

    fireEvent.press(screen.getByTestId('emptyview-action-arrow-left'));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('keeps the error view hidden while the novel is still loading', () => {
    const store = createStore({
      novel: undefined,
      loading: true,
      error: 'Novel not found on the source',
    });
    wireStoreSelectors(store);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    expect(screen.queryByText('Novel not found on the source')).toBeNull();
    expect(screen.getByTestId('novel-appbar')).toHaveTextContent('appbar');
  });

  it('keeps undefined-novel safety path for download action and guarded modals', () => {
    const store = createStore({ novel: undefined });
    wireStoreSelectors(store);

    render(
      // @ts-expect-error narrowed test props
      <NovelScreen navigation={navigation} route={route} />,
    );

    expect(screen.queryByTestId('jump-to-chapter-modal')).toBeNull();
    expect(screen.queryByTestId('edit-info-modal')).toBeNull();
    expect(screen.queryByTestId('download-custom-modal')).toBeNull();

    fireEvent.press(screen.getByTestId('select-undownloaded'));
    fireEvent.press(screen.getByTestId('action-download-outline'));

    expect(mockDownloadChapters).not.toHaveBeenCalled();
  });
});
