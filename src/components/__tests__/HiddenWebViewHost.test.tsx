import React from 'react';
import { Platform } from 'react-native';
import { act, render } from '@test-utils';
import {
  fetchViaWebviewForSite,
  subscribeHiddenWebview,
  completeHiddenWebviewRequest,
} from '@plugins/helpers/hiddenWebview';
import HiddenWebViewHost from '../HiddenWebViewHost';

const mockLoad = jest.fn();
jest.mock('react-native-webview', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockLoad(props);
    return null;
  },
}));
jest.mock('@hooks/persisted/useUserAgent', () => ({
  getUserAgent: () => 'App/1',
}));

it('overrides the Android package header without carrying a plugin user agent into the next request', async () => {
  const original = Platform.OS;
  Platform.OS = 'android';
  const url = 'https://example.org/catalogue';
  let id = 0;
  const unsubscribe = subscribeHiddenWebview(req => {
    if (req) id = req.id;
  });
  try {
    render(<HiddenWebViewHost />, { wrapper: React.Fragment });
    for (const userAgent of ['Plugin/1', undefined]) {
      let request!: ReturnType<typeof fetchViaWebviewForSite>;
      act(() => {
        request = fetchViaWebviewForSite(url, url, { userAgent });
      });
      act(() =>
        completeHiddenWebviewRequest(id, {
          ok: true,
          url,
          title: 'Catalogue',
          html: '<main>Catalogue</main>',
        }),
      );
      await request;
      expect(mockLoad).toHaveBeenLastCalledWith(
        expect.objectContaining({
          source: { uri: url, headers: { 'X-Requested-With': '' } },
          userAgent: userAgent ?? 'App/1',
        }),
      );
    }
  } finally {
    unsubscribe();
    Platform.OS = original;
  }
});

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
