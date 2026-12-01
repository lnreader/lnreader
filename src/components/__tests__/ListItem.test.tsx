import './mocks';
import { View as SlotView } from 'react-native';
import { fireEvent, render, screen } from '@test-utils';

import List from '@components/List/List';
import type { ThemeColors } from '@theme/types';

const mockTheme = {
  onSurface: '#111111',
  onSurfaceDisabled: '#999999',
  onSurfaceVariant: '#555555',
  outlineVariant: '#cccccc',
  primary: '#6200ee',
  rippleColor: '#eeeeee',
} as ThemeColors;

jest.mock('@hooks/persisted', () => ({
  useTheme: () => mockTheme,
}));

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const { View } = jest.requireActual('react-native');
  const frame = { height: 800, width: 400, x: 0, y: 0 };
  const insets = { bottom: 0, left: 0, right: 0, top: 0 };
  return {
    SafeAreaFrameContext: ReactModule.createContext(frame),
    SafeAreaInsetsContext: ReactModule.createContext(insets),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    SafeAreaView: ({ children, ...props }: { children: React.ReactNode }) =>
      ReactModule.createElement(View, props, children),
    initialWindowMetrics: { frame, insets },
    useSafeAreaFrame: () => frame,
    useSafeAreaInsets: () => insets,
  };
});

describe('List.Item', () => {
  it('announces title and description as one pressable row', () => {
    const onPress = jest.fn();
    render(
      <List.Item
        title="Backup"
        description="Create a local backup"
        icon="backup-restore"
        onPress={onPress}
        theme={mockTheme}
      />,
    );

    fireEvent.press(
      screen.getByRole('button', { name: 'Backup, Create a local backup' }),
    );

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('Create a local backup', {
        includeHiddenElements: true,
      }),
    ).toBeOnTheScreen();
  });

  it('ignores presses while disabled', () => {
    const onPress = jest.fn();
    render(
      <List.Item
        title="Clear cache"
        disabled
        onPress={onPress}
        theme={mockTheme}
      />,
    );

    const row = screen.getByRole('button', { name: 'Clear cache' });
    fireEvent.press(row);

    expect(onPress).not.toHaveBeenCalled();
    expect(row.props.accessibilityState).toEqual({ disabled: true });
  });

  it('renders custom leading and trailing elements', () => {
    render(
      <List.Item
        title="AniList"
        left={<SlotView testID="tracker-logo" />}
        right={<SlotView testID="tracker-check" />}
        theme={mockTheme}
      />,
    );

    expect(
      screen.getByTestId('tracker-logo', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('tracker-check', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });
});

describe('List.ColorItem', () => {
  it('shows the colour value and opens the picker on press', () => {
    const onPress = jest.fn();
    render(
      <List.ColorItem
        title="Accent color"
        color="#6750a4"
        onPress={onPress}
        theme={mockTheme}
      />,
    );

    fireEvent.press(
      screen.getByRole('button', { name: 'Accent color, #6750A4' }),
    );

    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
