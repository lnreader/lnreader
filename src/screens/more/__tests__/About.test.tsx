import * as Linking from 'expo-linking';
import { render, fireEvent, screen, waitFor } from '@test-utils';
import type { AboutScreenProps } from '@navigators/types';
import { showToast } from '@utils/showToast';
import AboutScreen from '../About';

jest.mock('@screens/novel/NovelContext', () => ({}));
jest.mock('../components/MoreHeader', () => ({ MoreHeader: () => null }));
jest.mock('@hooks/persisted', () => ({ useTheme: () => ({}) }));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));
jest.mock('@i18n/translations', () => ({ getString: (key: string) => key }));
jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native-device-info', () => ({
  getBuildNumber: () => '5000005',
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@components', () => {
  const { Text, View } = jest.requireActual('react-native');
  return {
    SafeAreaView: View,
    List: {
      Section: View,
      Divider: View,
      Item: ({
        title,
        description,
        onPress,
      }: {
        title: string;
        description?: string;
        onPress: () => void;
      }) => (
        <View>
          <Text onPress={onPress}>{title}</Text>
          <Text>{description}</Text>
        </View>
      ),
    },
  };
});

jest.mock('../../../../app.json', () => ({
  expo: { extra: { translationUpdateRepo: 'Example/reader' } },
}));
const fork = 'https://github.com/Example/reader';
const release = (code: number) => ({
  tag_name: 'translation-' + code,
  name: 'LNReader Translation ' + code,
  assets: [
    {
      name: 'LNReader-translation.apk',
      state: 'uploaded',
      size: 1234,
      browser_download_url:
        fork +
        '/releases/download/translation-' +
        code +
        '/LNReader-translation.apk',
    },
  ],
});

describe('About screen fork updates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens fork links and offers the checked APK only after finding a newer build', async () => {
    const newer = release(5000006);
    render(<AboutScreen {...({} as AboutScreenProps)} />);
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => newer } as Response);
    fireEvent.press(screen.getByText('aboutScreen.whatsNew'));
    expect(Linking.openURL).toHaveBeenCalledWith(fork + '/releases/latest');
    fireEvent.press(screen.getByText('aboutScreen.github'));
    expect(Linking.openURL).toHaveBeenCalledWith(fork);
    expect(screen.queryByText('aboutScreen.downloadApk')).toBeNull();
    fireEvent.press(screen.getByText('aboutScreen.checkUpdates'));
    expect(await screen.findByText(newer.name)).toBeTruthy();
    fireEvent.press(screen.getByText('aboutScreen.downloadApk'));
    expect(Linking.openURL).toHaveBeenCalledWith(
      newer.assets[0].browser_download_url,
    );
  });

  it('distinguishes an unavailable release from an up-to-date install', async () => {
    render(<AboutScreen {...({} as AboutScreenProps)} />);
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({ ok: false } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => release(5000005),
      } as Response);
    fireEvent.press(screen.getByText('aboutScreen.checkUpdates'));
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('aboutScreen.updateCheckFailed'),
    );
    fireEvent.press(screen.getByText('aboutScreen.checkUpdates'));
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('aboutScreen.upToDate'),
    );
    expect(screen.queryByText('aboutScreen.downloadApk')).toBeNull();
  });
});
