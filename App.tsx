import 'react-native-url-polyfill/auto';
import { enableFreeze } from 'react-native-screens';
import { PropsWithChildren, Suspense, useEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  MD3DarkTheme,
  MD3LightTheme,
  Provider as PaperProvider,
} from 'react-native-paper';

import AppErrorBoundary, {
  ErrorFallback,
} from '@components/AppErrorBoundary/AppErrorBoundary';
import CrashRecoveryGate from '@components/AppErrorBoundary/CrashRecoveryGate';
import HiddenWebViewHost from '@components/HiddenWebViewHost';
import ChallengeVerificationHost from '@components/ChallengeVerificationHost';
import AppLockGate from '@components/AppLock/AppLockGate';
import { CoverImageReduceMotionContext } from '@components/NovelCoverImage';

import Main from './src/navigators/Main';
import { useInitDatabase } from '@database/db';
import { useInitializeAppServices } from '@hooks/common/useInitializeAppServices';
import { useSecureScreen } from '@hooks/common/useSecureScreen';
import { opSqliteAdapter } from './src/rozenite/opSqliteAdapter';
import { useRozeniteSqlitePlugin } from '@rozenite/sqlite-plugin';
import { ThemeProvider, useTheme } from '@hooks/persisted/useTheme';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated';
import { useAppSettings } from '@hooks/persisted';
import {
  hideSplashScreen,
  hideSplashScreenEventually,
} from '@utils/splashScreen';

enableFreeze(true);
const sqliteAdapters = __DEV__ && opSqliteAdapter ? [opSqliteAdapter] : [];

/**
 * The Android window background is resolved from the system light/dark setting,
 * so it is bright white whenever the system is light – regardless of the theme
 * picked inside the app. Nothing between it and the navigators paints a
 * background of its own, so every frame in which no screen is drawn (mounting a
 * nested navigator, freezing the screen being left) shows through as a flash.
 * Painting the root view keeps the window covered at all times.
 */
const ThemedRootView = ({ children }: PropsWithChildren) => {
  const theme = useTheme();

  return (
    <GestureHandlerRootView
      style={[styles.flex, { backgroundColor: theme.background }]}
    >
      {children}
    </GestureHandlerRootView>
  );
};

const ThemedPaperProvider = ({ children }: PropsWithChildren) => {
  const theme = useTheme();
  const { reduceAppAnimations = false } = useAppSettings();
  const paperTheme = useMemo(() => {
    const baseTheme = theme.isDark ? MD3DarkTheme : MD3LightTheme;

    return {
      ...baseTheme,
      colors: {
        ...baseTheme.colors,
        ...theme,
      },
      animation: { ...baseTheme.animation, scale: reduceAppAnimations ? 0 : 1 },
    };
  }, [theme, reduceAppAnimations]);

  return (
    <PaperProvider theme={paperTheme}>
      <CoverImageReduceMotionContext.Provider value={reduceAppAnimations}>
        {children}
      </CoverImageReduceMotionContext.Provider>
    </PaperProvider>
  );
};

const Application = () => {
  const { reduceAppAnimations = false } = useAppSettings();
  useRozeniteSqlitePlugin({ adapters: sqliteAdapters });
  useSecureScreen();
  const { success: databaseReady, error: databaseError } = useInitDatabase();
  const { ready: servicesReady, error: servicesError } =
    useInitializeAppServices(Boolean(databaseReady));

  // On success the splash stays up until the library has loaded (see
  // `HideSplashWhenLibraryReady`), so the first frame shown is the real one.
  useEffect(() => {
    if (databaseError || servicesError) {
      hideSplashScreen();
    } else if (databaseReady && servicesReady) {
      hideSplashScreenEventually();
    }
  }, [databaseReady, databaseError, servicesReady, servicesError]);

  const initializationError = databaseError || servicesError;

  if (initializationError) {
    return (
      <ErrorFallback error={initializationError} resetError={() => null} />
    );
  }

  if (!databaseReady || !servicesReady) {
    return null;
  }

  return (
    <ThemedRootView>
      <ReducedMotionConfig
        mode={reduceAppAnimations ? ReduceMotion.Always : ReduceMotion.System}
      />
      <KeyboardProvider>
        <AppErrorBoundary>
          <SafeAreaProvider>
            <ThemedPaperProvider>
              <AppLockGate>
                <Main />
                <ChallengeVerificationHost />
              </AppLockGate>
              <HiddenWebViewHost />
            </ThemedPaperProvider>
          </SafeAreaProvider>
        </AppErrorBoundary>
      </KeyboardProvider>
    </ThemedRootView>
  );
};

const App = () => (
  <Suspense fallback={null}>
    <ThemeProvider>
      <CrashRecoveryGate>
        <Application />
      </CrashRecoveryGate>
    </ThemeProvider>
  </Suspense>
);

export default App;

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
});
