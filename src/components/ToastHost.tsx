import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@hooks/persisted';
import { subscribeToToasts } from '@utils/showToast';

// Matches ToastAndroid.SHORT
const DURATION_MS = 2000;

interface Toast {
  id: number;
  message: string;
}

/**
 * Draws showToast messages on iOS, which has no toast
 * Its own window keeps toasts above sheets and modals
 */
const ToastHost = () => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<Toast>();

  useEffect(() => {
    let nextId = 0;
    return subscribeToToasts(message => {
      setToast({ id: ++nextId, message });
      AccessibilityInfo.announceForAccessibility(message);
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(undefined), DURATION_MS);
    return () => clearTimeout(timeout);
  }, [toast]);

  if (!toast) return null;

  return (
    <FullWindowOverlay>
      <View pointerEvents="none" style={styles.container}>
        <Animated.View
          key={toast.id}
          entering={FadeIn}
          exiting={FadeOut}
          style={[
            styles.toast,
            {
              backgroundColor: theme.inverseSurface,
              // Clears the 80pt bottom nav bar
              marginBottom: insets.bottom + 96,
            },
          ]}
        >
          <Text style={[styles.message, { color: theme.inverseOnSurface }]}>
            {toast.message}
          </Text>
        </Animated.View>
      </View>
    </FullWindowOverlay>
  );
};

export default ToastHost;

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  message: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  toast: {
    borderRadius: 20,
    marginHorizontal: 24,
    maxWidth: 480,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
});
