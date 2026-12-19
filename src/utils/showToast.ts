import { Platform, ToastAndroid } from 'react-native';

type ToastListener = (message: string) => void;

const listeners = new Set<ToastListener>();

/** iOS has no toast, ToastHost draws these */
export const subscribeToToasts = (listener: ToastListener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const showToast = (...message: string[]) => {
  const text = message.join(' ');
  if (Platform.OS === 'android') {
    ToastAndroid.show(text, ToastAndroid.SHORT);
  } else {
    listeners.forEach(listener => listener(text));
  }
  if (__DEV__) {
    // oxlint-disable-next-line no-console
    console.trace('Toast: ', message);
  }
};
