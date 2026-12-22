import '@components/__tests__/mocks';
import { fireEvent, fireEventAsync, render, screen } from '@test-utils';
import { showToast } from '@utils/showToast';
import {
  clearChapterTranslationCache,
  clearTranslationCache,
} from '@services/translate/translationCache';
import { TranslationActions } from '../ReaderBottomSheet/TranslationActions';
import {
  DownloadNextTranslation,
  MatchReaderStyle,
  TranslationLayout,
} from '@components/translation/TranslationLayout';

const mockSave = jest.fn();
const load = jest.fn().mockResolvedValue(undefined);
jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({ reduceAppAnimations: true }),
  useTheme: () => ({
    primary: '#6750a4',
    surface: '#fffbfe',
    onSurface: '#1d1b20',
    onSurfaceVariant: '#49454f',
    outlineVariant: '#cac4d0',
    surfaceContainerHigh: '#ece6f0',
    scrim: '#000000',
    error: '#ba1a1a',
  }),
  useTranslateSettings: () => ({
    translateMode: 'dual',
    translateTargetLanguage: 'ar',
    translateItalic: true,
    translateColor: '#6b7280',
    setTranslateSettings: mockSave,
  }),
}));
jest.mock('@services/translate/translationCache', () => ({
  clearChapterTranslationCache: jest.fn(),
  clearTranslationCache: jest.fn(),
}));

const options = {
  wrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
};
const actions = (enabled = true) =>
  render(
    <TranslationActions
      novel={{ id: 17, pluginId: 'source' }}
      chapterId={32}
      enabled={enabled}
      getChapter={load}
    />,
    options,
  );
const press = (name: string | RegExp) =>
  fireEvent.press(screen.getByRole('button', { name }));
beforeEach(() => {
  jest.clearAllMocks();
});

it('opts into downloading the next translation without changing the current layout', () => {
  render(<DownloadNextTranslation />, options);
  const toggle = screen.getByRole('switch', {
    name: 'translation.downloadNext',
    checked: false,
  });
  fireEvent.press(toggle);
  expect(mockSave).toHaveBeenCalledWith({ downloadNextTranslation: true });
});

it('keeps the language and provider when changing layout or matching the reader style', () => {
  render(
    <>
      <TranslationLayout />
      <MatchReaderStyle />
    </>,
    options,
  );
  expect(screen.getByRole('radio', { checked: true })).toHaveTextContent(
    'translation.dualText',
  );
  fireEvent.press(
    screen.getByRole('radio', { name: 'translation.translatedOnly' }),
  );
  expect(mockSave).toHaveBeenCalledWith({ translateMode: 'translated' });
  press(/^translation\.matchReader,/);
  expect(mockSave).toHaveBeenLastCalledWith({
    translateColor: 'inherit',
    translateTextAlign: 'origin',
    translateItalic: false,
    translateUnderline: false,
  });
});

it('lets the reader cancel a library-wide clear, even with translation disabled', () => {
  actions(false);
  expect(
    screen.queryByRole('button', { name: /^translation\.loadChapter,/ }),
  ).toBeNull();
  press('translation.clearTranslationCache');
  expect(screen.getByText(/translation.confirmClearAll/)).toBeTruthy();
  press('common.cancel');
  expect(screen.queryByText('common.clear')).toBeNull();
  expect(clearTranslationCache).not.toHaveBeenCalled();
  expect(clearChapterTranslationCache).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it('clears only the active chapter after confirmation and waits for an explicit retry', async () => {
  actions();
  press('translation.clearChapterTranslation');
  expect(screen.getByText(/translation.confirmClearChapter/)).toBeTruthy();
  expect(clearChapterTranslationCache).not.toHaveBeenCalled();
  await fireEventAsync.press(screen.getByText('common.clear'));
  expect(screen.queryByText('common.clear')).toBeNull();
  expect(clearChapterTranslationCache).toHaveBeenCalledWith({
    novelId: 17,
    pluginId: 'source',
    chapterId: 32,
  });
  expect(clearTranslationCache).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  const retry = screen.getByRole('button', {
    name: /^translation\.loadChapter,/,
  });
  await fireEventAsync.press(retry);
  expect(retry).toBeEnabled();
  expect(load).toHaveBeenCalledTimes(1);
});

it('reports a failed library clear without fetching the current chapter', async () => {
  jest
    .mocked(clearTranslationCache)
    .mockRejectedValueOnce(new Error('Storage unavailable'));
  actions();
  press('translation.clearTranslationCache');
  await fireEventAsync.press(screen.getByText('common.clear'));
  expect(showToast).toHaveBeenCalledWith('translation.clearFailed');
  expect(clearTranslationCache).toHaveBeenCalledTimes(1);
  expect(clearChapterTranslationCache).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});
