import type { ComponentProps, ReactNode } from 'react';
import { render, screen } from '@test-utils';

import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import NativeTranslator from '@modules/native-translator';

import SettingsTranslationScreen from '../SettingsTranslationScreen';

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => children,
}));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

// The barrel reaches the plugin manager, which Jest can't load.
jest.mock('@hooks', () => ({
  useBoolean: jest.requireActual('@hooks/common/useBoolean').default,
}));
jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useTheme: jest.requireActual('@hooks/persisted/useTheme').useTheme,
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  useTranslationSettings: jest.fn(),
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: ReactNode }) => children,
}));

const native = jest.mocked(NativeTranslator);

const props = {
  navigation: { goBack: jest.fn(), navigate: jest.fn() },
} as unknown as ComponentProps<typeof SettingsTranslationScreen>;

const open = async (config: Record<string, unknown>) => {
  jest.mocked(useTranslationSettings).mockReturnValue({
    enabled: true,
    config,
    targetLang: 'en',
    chunkSize: 40,
    requestDelayMs: 0,
    requestTimeoutMs: 1000,
    maxParallelTranslations: 1,
    setTranslationSettings: jest.fn(),
    setProvider: jest.fn(),
    setProviderConfig: jest.fn(),
  } as unknown as ReturnType<typeof useTranslationSettings>);
  render(<SettingsTranslationScreen {...props} />);
  await screen.findByLabelText(/^Offline models/);
};

beforeEach(() => {
  jest.clearAllMocks();
  native.getDownloadedModels.mockResolvedValue(['en', 'ko']);
  native.getModelSize.mockResolvedValue(1);
});

it('does not start the offline engine for an online provider', async () => {
  await open({
    provider: 'libretranslate',
    endpoint: 'https://example.test',
    requiresApiKey: false,
  });

  expect(native.getDownloadedModels).not.toHaveBeenCalled();
});

it('counts the downloaded models once offline translation is chosen', async () => {
  await open({ provider: 'ondevice' });

  expect(
    await screen.findByLabelText('Offline models, Languages downloaded: 1'),
  ).toBeTruthy();
});
