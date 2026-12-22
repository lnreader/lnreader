import '@components/__tests__/mocks';
import { act, fireEvent, render, screen, waitFor } from '@test-utils';
import { PaperProvider } from 'react-native-paper';
import * as preferences from '@hooks/persisted/useTranslateSettings';
import {
  GtxCooldownError,
  gtxQueue,
} from '@services/translate/providers/gtxQueue';
import { DeepLProvider } from '@services/translate/providers/deeplProvider';
import { getProviderApiKey } from '@services/translate/providerKeys';
import type { ThemeColors } from '@theme/types';
import NovelSummary from '../NovelSummary';

jest.mock('@services/translate/providerKeys', () => ({
  getProviderApiKey: jest.fn(),
}));
jest.mock('@hooks/persisted', () => ({ useTheme: () => ({}) }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const mockSave = jest.fn();
function settings(values: Partial<preferences.TranslateSettings> = {}) {
  jest.spyOn(preferences, 'useTranslateSettings').mockReturnValue({
    ...preferences.initialTranslateSettings,
    translateEnabled: true,
    translateTargetLanguage: 'ar',
    setTranslateSettings: mockSave,
    ...values,
  });
}

const view = (summary: string) => (
  <NovelSummary
    summary={summary}
    theme={{} as ThemeColors}
    isExpanded={false}
  />
);
const renderSummary = (summary: string) =>
  render(view(summary), { wrapper: PaperProvider });
const press = (label: string) => fireEvent.press(screen.getByText(label));
const translate = () => press('novelScreen.translateSummary');

beforeEach(() => {
  jest.clearAllMocks();
  settings();
});
afterEach(() => jest.restoreAllMocks());

it('keeps the original UI for disabled translation or missing descriptions', () => {
  settings({ translateEnabled: false });
  const { rerender } = renderSummary('Story');
  expect(screen.getByText('Story')).toBeOnTheScreen();
  expect(screen.queryByText('novelScreen.translateSummary')).toBeNull();
  settings();
  rerender(view('   '));
  expect(screen.getByText('novelScreen.noSummary')).toBeOnTheScreen();
  expect(screen.queryByText('novelScreen.translateSummary')).toBeNull();
});

it('translates plain text only on demand and preserves line breaks, expansion and RTL', async () => {
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockResolvedValue('أولاً\n\n||||\n\nثانياً');
  const original = 'A < B & C\r\n\r\nSecond line';
  renderSummary(original);
  expect(request).not.toHaveBeenCalled();
  translate();
  const result = await screen.findByText('أولاً ثانياً');
  expect(result.props.children).toBe('أولاً\n\nثانياً');
  expect(result).toHaveStyle({ textAlign: 'right', writingDirection: 'rtl' });
  expect(result.props.numberOfLines).toBe(3);
  fireEvent.press(result);
  expect(result.props.numberOfLines).toBeUndefined();
  expect(request).toHaveBeenCalledWith(
    'A < B & C\n\n||||\n\nSecond line',
    'ar',
    expect.objectContaining({ providerId: 'gtx', apiKey: '' }),
  );
  expect(getProviderApiKey).not.toHaveBeenCalled();
  press('novelScreen.showOriginal');
  expect(screen.getByText('A < B & C Second line').props.children).toBe(
    original,
  );
  translate();
  expect(screen.getByText('أولاً ثانياً')).toBeOnTheScreen();
  expect(request).toHaveBeenCalledTimes(1);
});

it('lets the reader change just the description language without saving a chapter preference', async () => {
  const request = jest.spyOn(gtxQueue, 'request').mockResolvedValue('La ville');
  renderSummary('The city');
  press('Arabic');
  fireEvent.press(await screen.findByText('French (FR)'));
  expect(request).not.toHaveBeenCalled();
  translate();
  expect(await screen.findByText('La ville')).toHaveStyle({
    textAlign: 'left',
    writingDirection: 'ltr',
  });
  expect(request).toHaveBeenCalledWith('The city', 'fr', expect.anything());
  expect(mockSave).not.toHaveBeenCalled();
});

it('cancels on demand and ignores late responses after a refresh', async () => {
  let finish!: (value: string) => void;
  const pending = new Promise<string>(resolve => {
    finish = resolve;
  });
  const request = jest.spyOn(gtxQueue, 'request').mockReturnValue(pending);
  const { rerender } = renderSummary('Old story');
  translate();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  press('common.cancel');
  expect(request.mock.calls[0][2]?.signal?.aborted).toBe(true);
  translate();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  rerender(view('Updated story'));
  expect(request.mock.calls[1][2]?.signal?.aborted).toBe(true);
  await act(async () => finish('قديم'));
  expect(screen.getByText('Updated story')).toBeOnTheScreen();
  expect(screen.queryByText('قديم')).toBeNull();
});

it.each([
  ['A story', undefined, 'translation.googleLimited'],
  ['A mystery', Date.now() + 60000, 'translation.googlePaused'],
] as const)(
  'keeps "%s" visible and allows a manual retry',
  async (summary, deadline, message) => {
    const request = jest
      .spyOn(gtxQueue, 'request')
      .mockRejectedValueOnce(new GtxCooldownError(deadline))
      .mockResolvedValueOnce('قصة');
    renderSummary(summary);
    translate();
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.getByText(summary)).toBeOnTheScreen();
    expect(request).toHaveBeenCalledTimes(1);
    press('common.retry');
    expect(await screen.findByText('قصة')).toBeOnTheScreen();
  },
);

it('ignores a delayed result after the reader picks another language', async () => {
  let finish!: (value: string) => void;
  const pending = new Promise<string>(resolve => {
    finish = resolve;
  });
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce('La nuit');
  renderSummary('Night');
  translate();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  press('Arabic');
  fireEvent.press(await screen.findByText('French (FR)'));
  expect(request.mock.calls[0][2]?.signal?.aborted).toBe(true);
  translate();
  expect(await screen.findByText('La nuit')).toBeOnTheScreen();
  await act(async () => finish('الليل'));
  expect(screen.getByText('La nuit')).toBeOnTheScreen();
});

it('preserves the source on an incomplete response without exposing provider errors', async () => {
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockRejectedValueOnce(new Error('private provider details'))
    .mockResolvedValueOnce('');
  renderSummary('The castle');
  translate();
  expect(await screen.findByText('translation.failed')).toBeOnTheScreen();
  expect(screen.queryByText(/private provider details/)).toBeNull();
  press('common.retry');
  expect(await screen.findByText('translation.failed')).toBeOnTheScreen();
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.getByText('The castle')).toBeOnTheScreen();
});

it('uses the configured paid provider and never falls back to Google Free for a missing key', async () => {
  settings({ translateProvider: 'deepl', deeplPlan: 'pro' });
  const free = jest.spyOn(gtxQueue, 'request').mockRejectedValue(new Error());
  const paid = jest
    .spyOn(DeepLProvider, 'translateBatch')
    .mockResolvedValue(['كتاب']);
  jest
    .mocked(getProviderApiKey)
    .mockResolvedValueOnce('')
    .mockResolvedValueOnce('test-key');
  renderSummary('Book');
  translate();
  expect(
    await screen.findByText('novelScreen.summaryKeyRequired'),
  ).toBeOnTheScreen();
  expect(paid).not.toHaveBeenCalled();
  press('common.retry');
  expect(await screen.findByText('كتاب')).toBeOnTheScreen();
  expect(paid).toHaveBeenCalledWith(
    ['Book'],
    'ar',
    'test-key',
    { plan: 'pro' },
    expect.anything(),
  );
  expect(free).not.toHaveBeenCalled();
});
