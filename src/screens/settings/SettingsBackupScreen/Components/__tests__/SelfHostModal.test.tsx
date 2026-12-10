import { list } from '@api/remote';
import type { ThemeColors } from '@theme/types';
import type { ReactNode } from 'react';
import { ActivityIndicator } from 'react-native';
import { fetchTimeout } from '@utils/fetch/fetch';
import { act, fireEvent, render, screen } from '@test-utils';
import SelfHostModal from '../SelfHostModal';

jest.mock('@i18n/translations', () => ({
  getString: (key: string, params?: { error?: string }) =>
    params?.error ? `${key}: ${params.error}` : key,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: ReactNode }) => children,
}));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useTheme: () => mockTheme,
}));

jest.mock('@api/remote', () => ({
  list: jest.fn(),
}));

jest.mock('@utils/fetch/fetch', () => ({
  fetchTimeout: jest.fn(),
}));

jest.mock('@hooks/persisted/useSelfHost', () => ({
  useSelfHost: () => ({ host: 'http://host', setHost: jest.fn() }),
}));

jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: jest.fn() },
}));

const mockList = list as jest.Mock;
const mockFetchTimeout = fetchTimeout as jest.Mock;

const mockTheme = {
  error: '#b00020',
  onSurface: '#111111',
  onSurfaceDisabled: '#777777',
  outline: '#999999',
  primary: '#6200ee',
} as ThemeColors;

const openRestoreList = async () => {
  render(<SelfHostModal visible theme={mockTheme} closeModal={jest.fn()} />);
  fireEvent.press(screen.getByText('common.ok'));
  fireEvent.press(await screen.findByText('common.restore'));
};

describe('SelfHostModal restore list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchTimeout.mockResolvedValue({
      json: () => Promise.resolve({ name: 'LNReader' }),
    });
  });

  it('shows a loading indicator, then the error when listing fails', async () => {
    let rejectList: (error: Error) => void = () => {};
    mockList.mockReturnValue(
      new Promise((_, reject) => {
        rejectList = reject;
      }),
    );

    await openRestoreList();

    expect(screen.UNSAFE_queryByType(ActivityIndicator)).not.toBeNull();
    expect(
      screen.queryByText('backupScreen.noBackupFound'),
    ).not.toBeOnTheScreen();

    await act(async () => {
      rejectList(new Error('HTTP 500'));
    });

    expect(
      screen.getByText('backupScreen.remote.loadBackupsFailed: HTTP 500'),
    ).toBeOnTheScreen();
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    expect(
      screen.queryByText('backupScreen.noBackupFound'),
    ).not.toBeOnTheScreen();
  });
});
