import { Appearance } from 'react-native';
import { createMaterial3Theme } from '@pchmn/expo-material3-theme';
import { act, renderHook } from '@testing-library/react-native';
import { useMMKV } from 'react-native-mmkv';

import { ThemeProvider, useTheme } from '@hooks/persisted/useTheme';
import { DYNAMIC_THEME_ID, getSystemDynamicTheme } from '@theme/dynamic';
import { ePaperTheme } from '@theme/md3/ePaper';
import { E_PAPER_THEME_ID, lightThemes } from '@theme/md3';

jest.mock('@theme/dynamic', () => ({
  ...jest.requireActual('@theme/dynamic'),
  isDynamicThemeAvailable: true,
}));

const themeSeed = '#336699';
const generated = createMaterial3Theme(themeSeed);

const renderTheme = () =>
  renderHook(() => ({ theme: useTheme(), storage: useMMKV() }), {
    wrapper: ThemeProvider,
  });

describe('custom theme color', () => {
  afterEach(() => {
    const { result, unmount } = renderHook(useMMKV);
    result.current.clearAll();
    unmount();
  });

  it('generates light and dark palettes from a saved color and restores the preset on reset', () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    const appearanceListener = jest.spyOn(Appearance, 'addChangeListener');
    const { result } = renderTheme();
    const { storage } = result.current;

    act(() => {
      storage.set('APP_THEME_ID', lightThemes[1].id);
      storage.set('CUSTOM_ACCENT_COLOR', '#369');
    });
    expect(result.current.theme).toMatchObject({
      primary: generated.light.primary,
      onPrimary: generated.light.onPrimary,
      secondary: generated.light.secondary,
      tertiary: generated.light.tertiary,
      surface: generated.light.surface,
    });

    act(() => appearanceListener.mock.calls[0][0]({ colorScheme: 'dark' }));
    expect(result.current.theme.surface).toBe(generated.dark.surface);

    act(() => {
      storage.set('THEME_MODE', 'dark');
      storage.set('AMOLED_BLACK', true);
    });
    expect(result.current.theme).toMatchObject({
      primary: generated.dark.primary,
      onPrimary: generated.dark.onPrimary,
      primaryContainer: generated.dark.primaryContainer,
      background: '#000000',
      surface: '#000000',
    });

    act(() => {
      storage.remove('CUSTOM_ACCENT_COLOR');
      storage.set('THEME_MODE', 'light');
    });
    expect(result.current.theme).toMatchObject(lightThemes[1]);
  });

  it('uses the selected E-Paper or Dynamic Colors palette when a saved color is present', () => {
    const { result } = renderTheme();
    const { storage } = result.current;

    act(() => {
      storage.set('CUSTOM_ACCENT_COLOR', '#33669980');
      storage.set('THEME_MODE', 'light');
    });
    expect(result.current.theme.primary).toBe(generated.light.primary);

    act(() => storage.set('APP_THEME_ID', E_PAPER_THEME_ID));
    expect(result.current.theme).toMatchObject(ePaperTheme.light);

    act(() => storage.set('APP_THEME_ID', DYNAMIC_THEME_ID));
    expect(result.current.theme.primary).toBe(
      getSystemDynamicTheme().light.primary,
    );
  });
});
