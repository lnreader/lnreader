import type { ComponentProps, ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@test-utils';

import NativeTranslator from '@modules/native-translator';

import { useOfflineModels } from '../offlineModels';
import SettingsTranslationModelsScreen from '../SettingsTranslationModelsScreen';

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => children,
}));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useTheme: jest.requireActual('@hooks/persisted/useTheme').useTheme,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: ReactNode }) => children,
}));

const native = jest.mocked(NativeTranslator);

/** The engine's models, as the native side would report them. */
let models: string[];

const props = {
  navigation: { goBack: jest.fn() },
} as unknown as ComponentProps<typeof SettingsTranslationModelsScreen>;

const renderScreen = async () => {
  render(<SettingsTranslationModelsScreen {...props} />);
  await screen.findByLabelText('English, Built in');
};

beforeEach(() => {
  models = ['en'];
  native.getDownloadedModels.mockImplementation(async () => models);
  native.getModelSize.mockResolvedValue(36_400_000);
  native.downloadModel.mockReset();
  native.deleteModel.mockReset();
  useOfflineModels.setState({ sizes: {}, downloading: [], errors: {} }, true);
});

it('shows a download in progress, then the language with its size', async () => {
  let finish = () => {};
  native.downloadModel.mockImplementation(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  await renderScreen();

  fireEvent.press(screen.getByLabelText('한국어, Download, about 35 to 50 MB'));
  expect(native.downloadModel).toHaveBeenCalledWith('ko', true);
  expect(await screen.findByLabelText('한국어, Downloading…')).toBeTruthy();

  models = ['en', 'ko'];
  await act(async () => finish());
  expect(
    await screen.findByLabelText('한국어, 36 MB on this device'),
  ).toBeTruthy();
});

it('says why a download failed and lets it be tried again', async () => {
  native.downloadModel.mockRejectedValue(
    Object.assign(new Error('native text'), { code: 'ERR_NO_WIFI' }),
  );
  await renderScreen();

  fireEvent.press(screen.getByLabelText('日本語, Download, about 35 to 50 MB'));
  fireEvent.press(
    await screen.findByLabelText(
      '日本語, Download failed: not connected to Wi-Fi',
    ),
  );

  await waitFor(() => expect(native.downloadModel).toHaveBeenCalledTimes(2));
});

it('uses mobile data once the Wi-Fi switch is off', async () => {
  await renderScreen();

  fireEvent.press(
    screen.getByRole('switch', { name: 'Download over Wi-Fi only' }),
  );
  fireEvent.press(screen.getByLabelText('中文, Download, about 35 to 50 MB'));

  await waitFor(() =>
    expect(native.downloadModel).toHaveBeenCalledWith('zh', false),
  );
});

it('deletes a model only after confirmation, and never offers it for English', async () => {
  models = ['en', 'es'];
  native.deleteModel.mockImplementation(async () => {
    models = ['en'];
  });
  await renderScreen();

  fireEvent.press(screen.getByLabelText('English, Built in'));
  expect(screen.queryByText('Delete')).toBeNull();

  fireEvent.press(screen.getByLabelText('Español, 36 MB on this device'));
  expect(await screen.findByText('Delete Español?')).toBeTruthy();
  expect(native.deleteModel).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText('Delete'));
  expect(
    await screen.findByLabelText('Español, Download, about 35 to 50 MB'),
  ).toBeTruthy();
  expect(native.deleteModel).toHaveBeenCalledWith('es');
});
