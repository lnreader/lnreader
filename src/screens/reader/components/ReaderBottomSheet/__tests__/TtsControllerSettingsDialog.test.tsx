import React from 'react';

import { act, fireEvent, render, screen, within } from '@test-utils';
import {
  initialChapterReaderSettings,
  useChapterReaderSettings,
} from '@hooks/persisted/useSettings';
import TtsControllerSettingsDialog, {
  getTtsControllerSummary,
} from '../TtsControllerSettingsDialog';

jest.mock('@hooks/persisted/useSettings');

jest.mock('@components/AppErrorBoundary/AppErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@screens/novel/NovelContext', () => ({
  NovelContextProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

jest.mock('@hooks/persisted/useTheme', () => {
  const theme = {
    error: '#ba1a1a',
    onPrimaryContainer: '#21005d',
    onSurface: '#1d1b20',
    onSurfaceVariant: '#49454f',
    outlineVariant: '#cac4d0',
    primary: '#6750a4',
    primaryContainer: '#eaddff',
    scrim: '#000000',
    surface: '#fffbfe',
    surfaceContainerHigh: '#ece6f0',
    surfaceVariant: '#e7e0ec',
  };
  return {
    ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
    useTheme: () => theme,
  };
});

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({ reduceAppAnimations: false }),
  useTheme: () => ({
    error: '#ba1a1a',
    onPrimaryContainer: '#21005d',
    onSurface: '#1d1b20',
    onSurfaceVariant: '#49454f',
    outlineVariant: '#cac4d0',
    primary: '#6750a4',
    primaryContainer: '#eaddff',
    scrim: '#000000',
    surface: '#fffbfe',
    surfaceContainerHigh: '#ece6f0',
    surfaceVariant: '#e7e0ec',
  }),
}));

// The shared providers wait for safe-area insets that never arrive in tests.
const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <>{children}</>
);

// The hook's return type makes every tts key required, so tests start from a
// complete object.
const makeTts = (overrides = {}) => ({
  rate: 1,
  pitch: 1,
  autoPageAdvance: false,
  scrollToTop: true,
  rememberControllerPosition: false,
  controllerAutoFade: false,
  controllerFadeDelaySec: 3,
  controllerFadeOpacity: 0.3,
  ...overrides,
});

const mockSet = jest.fn();

const openDialog = (ttsOverrides = {}) => {
  const tts = makeTts(ttsOverrides);
  jest.mocked(useChapterReaderSettings).mockReturnValue({
    ...initialChapterReaderSettings,
    tts,
    setChapterReaderSettings: mockSet,
    saveCustomReaderTheme: jest.fn(),
    deleteCustomReaderTheme: jest.fn(),
  });
  render(<TtsControllerSettingsDialog visible onDismiss={jest.fn()} />, {
    wrapper: TestWrapper,
  });
  return tts;
};

// The testID sits on the shared Slider's outer View; the props live on the
// native slider mock inside it.
const innerSlider = (testID: string) =>
  within(screen.getByTestId(testID)).getByTestId('native-slider');

beforeEach(() => {
  mockSet.mockClear();
});

describe('TtsControllerSettingsDialog', () => {
  it('turns remember position on', () => {
    const tts = openDialog();

    fireEvent.press(
      screen.getByLabelText('Remember position between chapters'),
    );

    expect(mockSet).toHaveBeenCalledWith({
      tts: { ...tts, rememberControllerPosition: true },
    });
  });

  it('turns fade on', () => {
    const tts = openDialog();

    fireEvent.press(screen.getByLabelText('Fade while reading aloud'));

    expect(mockSet).toHaveBeenCalledWith({
      tts: { ...tts, controllerAutoFade: true },
    });
  });

  it('disables both sliders while fade is off', () => {
    openDialog();

    expect(innerSlider('fade-delay-slider').props.enabled).toBe(false);
    expect(innerSlider('fade-opacity-slider').props.enabled).toBe(false);
  });

  it('writes the delay once, when the slider is released', () => {
    const tts = openDialog({ controllerAutoFade: true });
    const slider = innerSlider('fade-delay-slider');
    expect(slider.props.enabled).toBe(true);

    act(() => {
      slider.props.onValueChange(5);
    });
    expect(mockSet).not.toHaveBeenCalled();
    act(() => {
      innerSlider('fade-delay-slider').props.onValueChangeFinished();
    });

    expect(mockSet).toHaveBeenCalledTimes(1);
    expect(mockSet).toHaveBeenCalledWith({
      tts: { ...tts, controllerFadeDelaySec: 5 },
    });
  });

  it('shows the delay and opacity in the labels', () => {
    openDialog({ controllerFadeDelaySec: 3, controllerFadeOpacity: 0.3 });

    expect(screen.getByText('Fade after: 3 s')).toBeOnTheScreen();
    expect(screen.getByText('Faded opacity: 30%')).toBeOnTheScreen();
  });
});

describe('getTtsControllerSummary', () => {
  it.each([
    [false, false, 'Off'],
    [true, false, 'Remember position'],
    [false, true, 'Fade to 30% after 3 s'],
    [true, true, 'Remember position · Fade to 30% after 3 s'],
  ])('remember %s, fade %s gives "%s"', (remember, fade, expected) => {
    expect(
      getTtsControllerSummary(
        makeTts({
          rememberControllerPosition: remember,
          controllerAutoFade: fade,
        }),
      ),
    ).toBe(expected);
  });
});
