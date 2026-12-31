import { fireEvent, render, screen } from '@test-utils';

import AutomaticBackupMaxCountDialog from '../AutomaticBackupMaxCountDialog';

jest.mock('@screens/novel/NovelContext', () => ({}));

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

jest.mock('@i18n/translations', () => ({
  getString: (key: string, options?: { count?: number }) =>
    options?.count !== undefined ? `${key}:${options.count}` : key,
}));

jest.mock('@hooks/persisted', () => {
  const { defaultTheme: mockTheme } = jest.requireActual(
    '@theme/md3/defaultTheme',
  );
  return {
    useTheme: () => mockTheme.dark,
    useAppSettings: () => ({
      reduceAppAnimations: true,
    }),
  };
});

describe('AutomaticBackupMaxCountDialog', () => {
  it('renders retention options and invokes onSelect when pressed', () => {
    const onSelect = jest.fn();
    render(
      <AutomaticBackupMaxCountDialog
        maxCount={5}
        visible={true}
        onCancel={jest.fn()}
        onSelect={onSelect}
      />,
    );

    expect(
      screen.getByText('backupScreen.automaticBackupMaxCountValue:5'),
    ).toBeTruthy();
    const unlimitedOption = screen.getByText(
      'backupScreen.automaticBackupMaxCountUnlimited',
    );
    expect(unlimitedOption).toBeTruthy();

    fireEvent.press(
      screen.getByText('backupScreen.automaticBackupMaxCountValue:3'),
    );
    expect(onSelect).toHaveBeenCalledWith(3);

    fireEvent.press(unlimitedOption);
    expect(onSelect).toHaveBeenCalledWith(0);
  });
});
