import NativeBackgroundTasks from '@modules/native-background-tasks';

export class OfflineError extends Error {
  constructor() {
    super('Waiting for an internet connection');
  }
}

export async function isOffline() {
  try {
    return (await NativeBackgroundTasks.isInternetAvailable?.()) === false;
  } catch {
    // A missing network API in an older development client is inconclusive.
    return false;
  }
}

// WorkManager may not have stopped the worker yet when fetch rejects. Leave
// its checkpoint on the interrupted chapter instead of counting a failure.
export async function throwIfOffline() {
  if (await isOffline()) throw new OfflineError();
}

export function observeInternet(onChange: (available: boolean) => void) {
  if (
    !NativeBackgroundTasks.isInternetAvailable ||
    !NativeBackgroundTasks.addListener
  ) {
    return;
  }
  let changed = false;
  const subscription = NativeBackgroundTasks.addListener(
    'InternetChanged',
    ({ available }) => {
      changed = true;
      onChange(available);
    },
  );
  // Also cover a reconnection between the failed request and subscribing.
  void isOffline().then(offline => {
    if (!changed) onChange(!offline);
  });
  return () => {
    changed = true;
    subscription.remove();
  };
}
