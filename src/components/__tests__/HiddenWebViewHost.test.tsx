import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen } from '@test-utils';
import HiddenWebViewHost from '../HiddenWebViewHost';
import {
  fetchViaWebviewForSite,
  subscribeHiddenWebview,
} from '@plugins/helpers/hiddenWebview';

type MockWebViewProps = {
  onMessage(event: { nativeEvent: { data: string } }): void;
  source: { uri: string };
};

const mockWebView: { props?: MockWebViewProps } = {};

const mockTheme = {
  primary: '#6750a4',
  onPrimary: '#ffffff',
  secondary: '#625b71',
  tertiary: '#7d5260',
  onTertiary: '#ffffff',
  onSecondary: '#ffffff',
  surface: '#fffbfe',
  onSurface: '#1d1b20',
  surfaceVariant: '#e7e0ec',
  onSurfaceVariant: '#49454f',
  outline: '#79747e',
  outlineVariant: '#cac4d0',
  rippleColor: 'rgba(0,0,0,0.1)',
};

jest.mock('react-native-webview', () => {
  const ReactMock = jest.requireActual<typeof import('react')>('react');
  const { View: ViewMock } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: ReactMock.forwardRef((props: MockWebViewProps, ref) => {
      ReactMock.useImperativeHandle(ref, () => ({
        injectJavaScript: jest.fn(),
      }));
      mockWebView.props = props;
      return ReactMock.createElement(ViewMock, {
        testID: 'mock-hidden-webview',
      });
    }),
  };
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@hooks/persisted/useUserAgent', () => ({
  getUserAgent: () => 'TestAgent/1.0',
}));

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({ reduceAppAnimations: false }),
  useTheme: () => mockTheme,
}));

jest.mock('@hooks/persisted/useTheme', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  useTheme: () => mockTheme,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const openRequestWithId = (url: string) => {
  let requestId: number | null = null;
  const unsubscribe = subscribeHiddenWebview(req => {
    if (req) {
      requestId = req.id;
    }
  });
  let pending!: ReturnType<typeof fetchViaWebviewForSite>;
  try {
    act(() => {
      pending = fetchViaWebviewForSite(url, 'https://fenrirealm.com', {
        timeoutMs: 5000,
      });
    });
  } finally {
    unsubscribe();
  }
  if (requestId === null) {
    throw new Error('Expected active hidden WebView request ID');
  }
  return { pending, requestId };
};

const postResult = (
  requestId: number,
  url: string,
  title: string,
  html: string,
) => {
  act(() => {
    mockWebView.props?.onMessage({
      nativeEvent: {
        data: JSON.stringify({
          type: 'result',
          id: requestId,
          ok: true,
          url,
          title,
          html,
        }),
      },
    });
  });
};

const getHiddenContainer = () => {
  const webview = screen.getByTestId('mock-hidden-webview', {
    includeHiddenElements: true,
  });
  let node = webview.parent;
  while (node && typeof node.type !== 'string') {
    node = node.parent;
  }
  return node;
};

describe('HiddenWebViewHost', () => {
  beforeEach(() => {
    mockWebView.props = undefined;
  });

  it('renders a fixed 390x844 off-screen mobile viewport hidden from touch and accessibility', async () => {
    render(<HiddenWebViewHost />);

    const url = 'https://fenrirealm.com/series/test/1';
    const { pending, requestId } = openRequestWithId(url);
    const container = getHiddenContainer();
    expect(container).not.toBeNull();
    const flatStyle = StyleSheet.flatten(container!.props.style);

    expect(flatStyle).toMatchObject({
      position: 'absolute',
      opacity: 0,
      overflow: 'hidden',
      width: 390,
      height: 844,
      left: -490,
      top: 0,
    });
    expect(container!.props.pointerEvents).toBe('none');
    expect(container!.props.importantForAccessibility).toBe(
      'no-hide-descendants',
    );
    expect(container!.props.accessibilityElementsHidden).toBe(true);

    postResult(
      requestId,
      url,
      'Test',
      '<html><body><p>Hello</p></body></html>',
    );
    await expect(pending).resolves.toMatchObject({ ok: true, title: 'Test' });
  });

  it('resolves the pending request and unmounts the WebView on result message', async () => {
    render(<HiddenWebViewHost />);

    const url = 'https://fenrirealm.com/series/test/2';
    const { pending, requestId } = openRequestWithId(url);

    expect(mockWebView.props?.source.uri).toBe(url);

    postResult(
      requestId,
      url,
      'Chapter 2',
      '<html><body><p>Chapter text</p></body></html>',
    );

    await expect(pending).resolves.toEqual({
      ok: true,
      url,
      title: 'Chapter 2',
      html: '<html><body><p>Chapter text</p></body></html>',
    });

    expect(
      screen.queryByTestId('mock-hidden-webview', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  });
});
