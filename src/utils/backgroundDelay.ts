import { requireOptionalNativeModule } from 'expo-modules-core';

const timer = requireOptionalNativeModule<{
  waitForDelay?: (ms: number) => Promise<void>;
}>('NativeBackgroundTasks');

// Only download and translation waits use the native clock. Keep the JS
// fallback for older development clients and tests.
export function backgroundTimer(ms: number, callback: () => void) {
  let active = true;
  let handle: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    if (active) callback();
  };
  if (timer?.waitForDelay && ms <= 60_000) {
    timer.waitForDelay(ms).then(wake, () => {
      if (active) handle = setTimeout(wake, ms);
    });
  } else {
    handle = setTimeout(wake, ms);
  }
  return () => {
    active = false;
    if (handle !== undefined) clearTimeout(handle);
  };
}

export function backgroundDelay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Translation cancelled'));
    if (ms <= 0) return resolve();
    const abort = () => {
      cancel();
      reject(new Error('Translation cancelled'));
    };
    const cancel = backgroundTimer(ms, () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    });
    signal?.addEventListener('abort', abort, { once: true });
  });
}
