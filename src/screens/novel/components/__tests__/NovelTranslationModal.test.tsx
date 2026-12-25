import { fireEvent, render, screen, waitFor } from '@test-utils';

import { getAllNovelChapters } from '@database/queries/ChapterQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { backgroundTasks } from '@services/backgroundTasks';
import { showToast } from '@utils/showToast';

import NovelTranslationModal from '../NovelTranslationModal';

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
  getAllNovelChapters: jest.fn(),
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

const chapter = (
  id: number,
  page: string,
  position: number,
  scanlator: string | null = null,
) =>
  ({
    id,
    name: `Ch ${id}`,
    path: `/c${id}`,
    page,
    position,
    scanlator,
  }) as ChapterInfo;

const setNovelLanguage = (targetLang?: string) =>
  jest.mocked(useNovelTranslationSettings).mockReturnValue({
    autoTranslate: false,
    targetLang,
    setNovelTranslationSettings: jest.fn(),
  });

const pressTranslateAll = async () => {
  render(
    <NovelTranslationModal
      novel={novel}
      excludedScanlators={['Fan TL']}
      visible
      hideModal={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByText('Translate all'));
  await waitFor(() => expect(backgroundTasks.enqueue).toHaveBeenCalled());
  return jest.mocked(backgroundTasks.enqueue).mock.calls[0][0] as {
    data: { targetLang: string; chapters: { chapterId: number }[] };
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useTranslationSettings).mockReturnValue({
    enabled: true,
    config: { provider: 'libretranslate' },
    targetLang: 'fr',
  } as unknown as ReturnType<typeof useTranslationSettings>);
  setNovelLanguage(undefined);
});

describe('NovelTranslationModal: Translate all', () => {
  it('queues every chapter in the database, not only those loaded on screen', async () => {
    // Long novels are loaded in batches of 1,000, so the screen's own list
    // would silently leave the rest of the novel out of the job.
    const all = Array.from({ length: 1500 }, (_, i) => chapter(i + 1, '1', i));
    jest.mocked(getAllNovelChapters).mockResolvedValue(all);

    const task = await pressTranslateAll();

    expect(getAllNovelChapters).toHaveBeenCalledWith(7);
    expect(task.data.chapters).toHaveLength(1500);
  });

  it('queues chapters in reading order rather than database order', async () => {
    jest
      .mocked(getAllNovelChapters)
      .mockResolvedValue([
        chapter(1, '2', 0),
        chapter(2, '1', 1),
        chapter(3, '1', 0),
      ]);

    const task = await pressTranslateAll();

    expect(task.data.chapters.map(c => c.chapterId)).toEqual([3, 2, 1]);
  });

  it('skips chapters from scanlators the reader excluded', async () => {
    jest
      .mocked(getAllNovelChapters)
      .mockResolvedValue([
        chapter(1, '1', 0, 'Fan TL'),
        chapter(2, '1', 1, 'Official'),
        chapter(3, '1', 2),
      ]);

    const task = await pressTranslateAll();

    expect(task.data.chapters.map(c => c.chapterId)).toEqual([2, 3]);
  });

  it('fixes the target language on the job when it is queued', async () => {
    jest.mocked(getAllNovelChapters).mockResolvedValue([chapter(1, '1', 0)]);
    setNovelLanguage('de');

    const task = await pressTranslateAll();

    expect(task.data.targetLang).toBe('de');
  });

  it('says what is missing instead of queueing an offline run without models', async () => {
    jest.mocked(getAllNovelChapters).mockResolvedValue([chapter(1, '1', 0)]);
    jest.mocked(useTranslationSettings).mockReturnValue({
      enabled: true,
      config: { provider: 'ondevice' },
      targetLang: 'en',
    } as unknown as ReturnType<typeof useTranslationSettings>);

    render(
      <NovelTranslationModal novel={novel} visible hideModal={jest.fn()} />,
    );
    fireEvent.press(screen.getByText('Translate all'));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        expect.stringContaining('No translation models'),
      ),
    );
    expect(backgroundTasks.enqueue).not.toHaveBeenCalled();
  });

  it('uses the global language when the novel has no override', async () => {
    jest.mocked(getAllNovelChapters).mockResolvedValue([chapter(1, '1', 0)]);

    const task = await pressTranslateAll();

    expect(task.data.targetLang).toBe('fr');
  });
});
