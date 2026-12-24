import { fireEvent, render, screen, waitFor } from '@test-utils';

import { getChaptersByIds } from '@database/queries/ChapterQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { backgroundTasks } from '@services/backgroundTasks';

import TranslateChaptersModal from '../TranslateChaptersModal';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));
// SafeAreaProvider renders nothing until it has window metrics, which Jest
// never supplies.
jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const { View } = jest.requireActual('react-native');
  const frame = { height: 800, width: 400, x: 0, y: 0 };
  const insets = { bottom: 0, left: 0, right: 0, top: 0 };
  return {
    SafeAreaFrameContext: ReactModule.createContext(frame),
    SafeAreaInsetsContext: ReactModule.createContext(insets),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    SafeAreaView: ({ children, ...props }: { children: React.ReactNode }) =>
      ReactModule.createElement(View, props, children),
    initialWindowMetrics: { frame, insets },
    useSafeAreaFrame: () => frame,
    useSafeAreaInsets: () => insets,
  };
});
jest.mock('@database/queries/ChapterQueries', () => ({
  getChaptersByIds: jest.fn(),
}));
jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: jest.fn() },
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  useTranslationSettings: jest.fn(),
}));
jest.mock('@hooks/persisted/useNovelTranslationSettings', () => ({
  useNovelTranslationSettings: jest.fn(),
}));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));
jest.mock('@plugins/pluginManager', () => ({ getPlugin: () => undefined }));
// @test-utils imports NovelContext, whose library context reaches the real
// background task queue and its native module.
jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: unknown }) => children,
}));
// The barrel pulls in trackers and plugins, which need native config Jest
// lacks; only these two hooks are needed from it.
jest.mock('@hooks/persisted', () => ({
  useTheme: jest.requireActual('@hooks/persisted/useTheme').useTheme,
  useAppSettings: jest.requireActual('@hooks/persisted/useSettings')
    .useAppSettings,
}));

const novel = { id: 7, name: 'Novel', pluginId: 'plug' } as NovelInfo;

const chapter = (id: number, position: number, isDownloaded = false) =>
  ({
    id,
    name: `Ch ${id}`,
    path: `/c${id}`,
    page: '1',
    position,
    isDownloaded,
  }) as ChapterInfo;

const setSettings = (overrides: Record<string, unknown> = {}) =>
  jest.mocked(useTranslationSettings).mockReturnValue({
    enabled: true,
    config: {
      provider: 'libretranslate',
      endpoint: 'https://example.test',
      requiresApiKey: false,
    },
    targetLang: 'en',
    ...overrides,
  } as unknown as ReturnType<typeof useTranslationSettings>);

const onQueued = jest.fn();
const hideModal = jest.fn();
const chapterIds = [2, 1];

const open = () =>
  render(
    <TranslateChaptersModal
      novel={novel}
      chapterIds={chapterIds}
      hideModal={hideModal}
      onQueued={onQueued}
    />,
  );

const queuedTask = () =>
  jest.mocked(backgroundTasks.enqueue).mock.calls[0]?.[0] as unknown as {
    data: { chapters: { chapterId: number }[] };
  };

beforeEach(() => {
  jest.clearAllMocks();
  setSettings();
  jest.mocked(useNovelTranslationSettings).mockReturnValue({
    autoTranslate: false,
    targetLang: undefined,
    setNovelTranslationSettings: jest.fn(),
  });
  jest
    .mocked(getChaptersByIds)
    .mockResolvedValue([chapter(2, 1), chapter(1, 0)]);
});

describe('TranslateChaptersModal', () => {
  it('queues the selection in reading order with the selected provider', async () => {
    open();
    await waitFor(() =>
      expect(screen.getByText('Translate')).not.toBeDisabled(),
    );
    fireEvent.press(screen.getByText('Translate'));

    await waitFor(() => expect(onQueued).toHaveBeenCalled());
    expect(queuedTask().data.chapters.map(c => c.chapterId)).toEqual([1, 2]);
  });

  it('says what is missing and leads to the settings instead of queueing', async () => {
    setSettings({
      config: {
        provider: 'gemini',
        model: 'm',
        systemPrompt: '',
        userPromptTemplate: '{TEXT}',
      },
    });
    open();

    await screen.findByText(/needs an API key/);
    fireEvent.press(screen.getByText('Open settings'));

    expect(mockNavigate).toHaveBeenCalledWith('MoreStack', {
      screen: 'SettingsStack',
      params: { screen: 'TranslationSettings' },
    });
    expect(backgroundTasks.enqueue).not.toHaveBeenCalled();
  });
});
