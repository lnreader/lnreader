import React, { createRef } from 'react';
import type WebView from 'react-native-webview';

import { fireEvent, render, screen } from '@test-utils';
import type { ThemeColors } from '@theme/types';
import Appbar from '../Appbar';

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

// The barrel pulls in plugins and trackers, which don't load under Jest.
jest.mock('@components', () => ({
  IconButtonV2: jest.requireActual('@components/IconButtonV2/IconButtonV2')
    .default,
}));

// The real provider renders nothing until it has measured the window.
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@hooks/persisted/useTheme', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const theme = {
  error: '#ba1a1a',
  onSurface: '#1d1b20',
  onSurfaceVariant: '#49454f',
  surface: '#fffbfe',
  surface2: '#f3edf7',
} as ThemeColors;

const renderAppbar = () => {
  const navigateTo = jest.fn();
  render(
    <Appbar
      title="Example"
      currentUrl="https://example.com/novel"
      theme={theme}
      canGoBack={false}
      canGoForward={false}
      webView={createRef<WebView<object>>()}
      setMenuVisible={jest.fn()}
      goBack={jest.fn()}
      navigateTo={navigateTo}
    />,
  );
  fireEvent.press(screen.getByText('https://example.com/novel'));
  return { navigateTo, input: screen.getByPlaceholderText('Enter address') };
};

describe('WebView Appbar address editor', () => {
  it('keeps the editor open with an error for a non-web address', () => {
    const { navigateTo, input } = renderAppbar();

    fireEvent.changeText(input, 'javascript:alert(1)');
    fireEvent(input, 'submitEditing');
    fireEvent(input, 'blur');

    expect(navigateTo).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Enter address')).toBeTruthy();
    expect(
      screen.getByText('Enter a valid http or https address'),
    ).toBeTruthy();

    fireEvent.changeText(input, 'example.org');
    expect(
      screen.queryByText('Enter a valid http or https address'),
    ).toBeNull();
  });

  it('navigates to a bare host over https and closes the editor', () => {
    const { navigateTo, input } = renderAppbar();

    fireEvent.changeText(input, 'example.org/novel');
    fireEvent(input, 'submitEditing');

    expect(navigateTo).toHaveBeenCalledWith('https://example.org/novel');
    expect(screen.queryByPlaceholderText('Enter address')).toBeNull();
  });
});
