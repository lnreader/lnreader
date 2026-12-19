import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import DeviceInfo from 'react-native-device-info';

import { MMKVStorage } from '@utils/mmkv/mmkv';

import { useAppUpdateChecker as useForkUpdateChecker } from '../useAppUpdateChecker';
import { checkForForkUpdate } from '../forkRelease';

jest.mock('../../../../app.json', () => ({
  expo: { extra: { translationUpdateRepo: 'Example/reader' } },
}));

jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('@i18n/translations', () => ({ getString: (key: string) => key }));

jest.mock('@utils/mmkv/mmkv', () => ({
  MMKVStorage: {
    getNumber: jest.fn(),
    getString: jest.fn(),
    set: jest.fn(),
  },
}));

jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: {
    getBuildNumber: jest.fn(),
  },
}));

const mockRelease = {
  tag_name: 'translation-5000005',
  name: 'LNReader Translation 2.1.5 · 5000005',
  body: 'Release notes',
  assets: [
    {
      name: 'LNReader-translation.apk',
      browser_download_url:
        'https://github.com/Example/reader/releases/download/translation-5000005/LNReader-translation.apk',
      size: 1234,
      state: 'uploaded',
    },
  ],
};

const mockFetchRelease = (release: unknown = mockRelease) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    json: jest.fn().mockResolvedValue(release),
  } as unknown as Response);

describe('useForkUpdateChecker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(DeviceInfo.getBuildNumber).mockReturnValue('5000004');
    jest.mocked(MMKVStorage.getNumber).mockReturnValue(undefined);
    jest.mocked(MMKVStorage.getString).mockReturnValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports a newer fork build with an unchanged upstream version', async () => {
    const request = mockFetchRelease();

    const { result } = renderHook(useForkUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(request).toHaveBeenCalledWith(
      'https://api.github.com/repos/Example/reader/releases/latest',
      expect.any(Object),
    );
    expect(result.current.latestRelease).toEqual({
      tag_name: mockRelease.tag_name,
      name: mockRelease.name,
      body: mockRelease.body,
      downloadUrl: mockRelease.assets[0].browser_download_url,
    });
  });

  it('persists and immediately suppresses the ignored release', async () => {
    mockFetchRelease();

    const { result } = renderHook(useForkUpdateChecker);
    await waitFor(() => expect(result.current.isNewVersion).toBe(true));

    act(() => result.current.ignoreVersion(mockRelease.tag_name));

    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'TRANSLATION_SKIPPED_UPDATE',
      mockRelease.tag_name,
    );
    expect(result.current.isNewVersion).toBe(false);
  });

  it('does not report a release that was ignored previously', async () => {
    jest.mocked(MMKVStorage.getString).mockReturnValue(mockRelease.tag_name);
    mockFetchRelease();

    const { result } = renderHook(useForkUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('reports a newer release after an older version was ignored', async () => {
    jest.mocked(MMKVStorage.getString).mockReturnValue('translation-5000004');
    mockFetchRelease();

    const { result } = renderHook(useForkUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
  });

  it.each(['5000005', '5000006'])(
    'never offers a downgrade or reinstall to build %s',
    async installed => {
      jest.mocked(DeviceInfo.getBuildNumber).mockReturnValue(installed);
      mockFetchRelease();
      await expect(checkForForkUpdate()).resolves.toBeNull();
    },
  );

  it.each([
    { tag_name: 'v9.0.0' },
    { tag_name: 'translation-5000005-beta' },
    { draft: true },
    { prerelease: true },
    { assets: [] },
    { assets: [{ ...mockRelease.assets[0], state: 'starter' }] },
    { assets: [{ ...mockRelease.assets[0], size: 0 }] },
    { assets: [{ ...mockRelease.assets[0], name: 'other.apk' }] },
    {
      assets: [
        {
          ...mockRelease.assets[0],
          browser_download_url:
            'https://github.com/lnreader/lnreader/releases/latest/download/LNReader-translation.apk',
        },
      ],
    },
  ])('rejects an unrelated or incomplete release %j', async data => {
    mockFetchRelease({ ...mockRelease, ...data });
    await expect(checkForForkUpdate()).rejects.toThrow();
  });

  it('shares concurrent requests and lets a manual check bypass cooldown and skip', async () => {
    jest.mocked(MMKVStorage.getNumber).mockReturnValue(Date.now());
    jest.mocked(MMKVStorage.getString).mockReturnValue(mockRelease.tag_name);
    const request = mockFetchRelease();
    renderHook(useForkUpdateChecker);
    expect(request).not.toHaveBeenCalled();
    const first = checkForForkUpdate();
    expect(checkForForkUpdate()).toBe(first);
    await expect(first).resolves.toMatchObject({
      tag_name: mockRelease.tag_name,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries an offline check on foreground and throttles successful checks', async () => {
    const request = mockFetchRelease().mockRejectedValueOnce(
      new Error('Offline'),
    );
    const remove = jest.fn();
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove });
    const { result, unmount } = renderHook(useForkUpdateChecker);
    const foreground = listener.mock.calls[0][1];
    await expect(checkForForkUpdate()).rejects.toThrow('Offline');
    expect(MMKVStorage.set).not.toHaveBeenCalled();
    await act(async () => {
      foreground('active');
    });
    expect(result.current.isNewVersion).toBe(true);
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'TRANSLATION_LAST_UPDATE_CHECK',
      expect.any(Number),
    );
    jest.mocked(MMKVStorage.getNumber).mockReturnValue(Date.now());
    await act(async () => {
      foreground('active');
    });
    expect(request).toHaveBeenCalledTimes(2);
    unmount();
    expect(remove).toHaveBeenCalled();
  });
});
