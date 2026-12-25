import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@test-utils';

import {
  getDownloadedOrTranslatedChapters,
  getNovelDownloadedChapters,
} from '@database/queries/ChapterQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { backgroundTasks } from '@services/backgroundTasks';
import type { EpubExportData } from '@services/backgroundTasks/contracts';
import {
  listSavedTranslations,
  type TranslationOrigin,
} from '@services/translation';

import ExportNovelAsEpubButton from '../ExportNovelAsEpubButton';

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
  getDownloadedOrTranslatedChapters: jest.fn(),
  getNovelDownloadedChapters: jest.fn(),
}));
jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: jest.fn() },
}));
jest.mock('@services/translation', () => ({
  ...jest.requireActual('@services/translation/languages'),
  listSavedTranslations: jest.fn(),
  providerOrigin: (id: string) => (id === 'ondevice' ? 'offline' : 'online'),
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  useTranslationSettings: jest.fn(),
}));
jest.mock('@hooks/persisted/useNovelTranslationSettings', () => ({
  useNovelTranslationSettings: jest.fn(),
}));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));
jest.mock('@utils/Storages', () => ({ NOVEL_STORAGE: '/novels' }));
jest.mock('@plugins/pluginManager', () => ({ getPlugin: () => undefined }));
jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: unknown }) => children,
}));
// The barrel pulls in trackers and plugins, which need native config Jest
// lacks.
jest.mock('@hooks/persisted', () => ({
  useTheme: jest.requireActual('@hooks/persisted/useTheme').useTheme,
  useAppSettings: jest.requireActual('@hooks/persisted/useSettings')
    .useAppSettings,
  useChapterReaderSettings: () => ({
    epubLocation: '/downloads',
    customCSS: '',
    customJS: '',
    setChapterReaderSettings: jest.fn(),
  }),
}));

const novel = { id: 7, name: 'Novel', pluginId: 'plug' } as NovelInfo;

const chapter = (id: number, isDownloaded = true) =>
  ({ id, name: `Ch ${id}`, chapterNumber: id, isDownloaded }) as ChapterInfo;

const setTranslation = (
  enabled: boolean,
  saved: [number, TranslationOrigin[]][] = [],
) => {
  jest.mocked(useTranslationSettings).mockReturnValue({
    enabled,
    targetLang: 'de',
    config: { provider: 'gemini' },
  } as unknown as ReturnType<typeof useTranslationSettings>);
  jest.mocked(listSavedTranslations).mockResolvedValue(new Map(saved));
};

const openDialog = () => {
  render(
    <ExportNovelAsEpubButton
      novel={novel}
      renderIcon={onPress => <Text onPress={onPress}>open</Text>}
    />,
  );
  fireEvent.press(screen.getByText('open'));
};

const chooseTranslation = async () => {
  openDialog();
  fireEvent.press(await screen.findByLabelText('Translation (Français)'));
};

const exportAndGetTask = async () => {
  fireEvent.press(screen.getByText('Export'));
  await waitFor(() => expect(backgroundTasks.enqueue).toHaveBeenCalled());
  const task = jest.mocked(backgroundTasks.enqueue).mock.calls[0][0] as {
    data: EpubExportData;
  };
  return {
    ...task.data,
    files: task.data.chapters.map(({ htmlPath }) =>
      htmlPath.replace('/novels/plug/7/', ''),
    ),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useNovelTranslationSettings).mockReturnValue({
    autoTranslate: false,
    targetLang: 'fr',
    setNovelTranslationSettings: jest.fn(),
  });
  jest
    .mocked(getNovelDownloadedChapters)
    .mockResolvedValue([chapter(1), chapter(2), chapter(3)]);
  jest
    .mocked(getDownloadedOrTranslatedChapters)
    .mockResolvedValue([chapter(1), chapter(2), chapter(3), chapter(4, false)]);
});

describe('EPUB export with translation disabled', () => {
  it('offers no choice, reads no translations and exports the original', async () => {
    setTranslation(false, [[1, ['online']]]);
    openDialog();

    expect(screen.queryByText('Text to export')).toBeNull();
    const task = await exportAndGetTask();

    expect(listSavedTranslations).not.toHaveBeenCalled();
    expect(getDownloadedOrTranslatedChapters).not.toHaveBeenCalled();
    expect(task.files).toEqual([
      '1/index.html',
      '2/index.html',
      '3/index.html',
    ]);
    expect(task.fileName).toBe('Novel');
    expect(task.metadata).toMatchObject({
      language: 'en',
      bookId: 'urn:lnreader:plug:7',
    });
    expect(task.translation).toBeUndefined();
  });
});

describe('EPUB export with translation enabled', () => {
  it('exports the original unless the reader chooses otherwise', async () => {
    setTranslation(true, [[1, ['online']]]);
    openDialog();
    await screen.findByLabelText('Translation (Français)');

    expect(screen.queryByText(/Chapters with a translation/)).toBeNull();
    const task = await exportAndGetTask();

    expect(listSavedTranslations).toHaveBeenCalledWith('plug', 7, 'fr');
    expect(task.files).toEqual([
      '1/index.html',
      '2/index.html',
      '3/index.html',
    ]);
    expect(task.metadata.language).toBe('en');
    expect(task.translation).toBeUndefined();
  });

  it('says so when the novel has no translation, and does not offer it', async () => {
    setTranslation(true);
    openDialog();

    fireEvent.press(
      await screen.findByLabelText(
        'Translation (Français): none saved for this novel',
      ),
    );

    expect(
      screen.getByLabelText('Original').props.accessibilityState,
    ).toMatchObject({ checked: true });
    expect(screen.queryByText(/Chapters with a translation/)).toBeNull();
  });

  it('counts translations and keeps the original for the rest by default', async () => {
    setTranslation(true, [
      [2, ['online']],
      [4, ['online']],
    ]);
    await chooseTranslation();

    screen.getByText('Chapters with a translation: 2 of 4');
    screen.getByText(/Translated but not downloaded: 1/);
    screen.getByText('Chapters without a translation: 2');
    expect(screen.queryByText('Use the offline one')).toBeNull();
    const task = await exportAndGetTask();

    expect(task.files).toEqual([
      '1/index.html',
      '2/index.fr.html',
      '3/index.html',
      '4/index.fr.html',
    ]);
    expect(task.fileName).toBe('Novel (fr)');
    expect(task.metadata).toMatchObject({
      language: 'fr',
      bookId: 'urn:lnreader:plug:7:fr',
    });
    expect(task.translation).toEqual({ leftOut: 0 });
  });

  it('leaves untranslated chapters out when asked', async () => {
    setTranslation(true, [[2, ['online']]]);
    await chooseTranslation();
    fireEvent.press(screen.getByLabelText('Leave them out'));

    const task = await exportAndGetTask();

    expect(task.files).toEqual(['2/index.fr.html']);
    expect(task.translation?.leftOut).toBeGreaterThan(0);
  });

  it('follows the range, and refuses one without any translation', async () => {
    setTranslation(true, [[2, ['online']]]);
    await chooseTranslation();
    fireEvent.press(screen.getByLabelText('Export All Chapters'));
    const [start] = screen.getAllByDisplayValue('').slice(-2);
    fireEvent.changeText(start, '3');
    const [end] = screen.getAllByDisplayValue('').slice(-1);
    fireEvent.changeText(end, '3');

    screen.getByText('Chapters with a translation: 0 of 1');
    screen.getByText(/None of the chosen chapters has a translation/);
    fireEvent.press(screen.getByText('Export'));
    expect(backgroundTasks.enqueue).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByDisplayValue('Novel (fr)'), 'My book');
    fireEvent.changeText(screen.getAllByDisplayValue('3')[0], '2');
    screen.getByText('Chapters with a translation: 1 of 2');
    const task = await exportAndGetTask();

    expect(task.files).toEqual(['2/index.fr.html', '3/index.html']);
    expect(task.fileName).toBe('My book');
  });

  it('lets the reader choose between two kinds of translation', async () => {
    setTranslation(true, [
      [1, ['offline', 'online']],
      [2, ['online']],
    ]);
    await chooseTranslation();

    expect(
      screen.getByLabelText('Use the online one').props.accessibilityState,
    ).toMatchObject({ checked: true });
    fireEvent.press(screen.getByLabelText('Use the offline one'));
    const task = await exportAndGetTask();

    expect(task.files.slice(0, 2)).toEqual([
      '1/index.fr.offline.html',
      '2/index.fr.html',
    ]);
  });
});
