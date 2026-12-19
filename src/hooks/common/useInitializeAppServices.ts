import { useEffect, useState } from 'react';

import { initializeInstalledPlugins } from '@plugins/pluginManager';
import { backgroundTasks } from '@services/backgroundTasks';
import { withTimeout } from '@utils/withTimeout';

type AppServicesState = {
  ready: boolean;
  error?: Error;
};

/**
 * How long each startup step may take before the app goes on without it. The
 * splash stays up until these finish, so a stalled step (a plugin download on
 * a bad connection, say) must not be able to hold the app on the logo.
 */
export const SERVICE_INIT_TIMEOUT_MS = 10 * 1000;

let initializationPromise: Promise<void> | undefined;

/** Forgets the cached startup so the next hook run starts it again. For tests. */
export const resetAppServicesInitialization = () => {
  initializationPromise = undefined;
};

const initializeAppServices = (): Promise<void> => {
  if (!initializationPromise) {
    initializationPromise = withTimeout(
      initializeInstalledPlugins(),
      SERVICE_INIT_TIMEOUT_MS,
    )
      .then(async () => {
        await withTimeout(backgroundTasks.refresh(), SERVICE_INIT_TIMEOUT_MS);
      })
      .catch(error => {
        initializationPromise = undefined;
        throw error;
      });
  }

  return initializationPromise;
};

export const useInitializeAppServices = (
  databaseReady: boolean,
): AppServicesState => {
  const [state, setState] = useState<AppServicesState>({ ready: false });

  useEffect(() => {
    if (!databaseReady) return;

    let isActive = true;

    initializeAppServices()
      .then(() => {
        if (isActive) setState({ ready: true });
      })
      .catch(error => {
        if (!isActive) return;

        setState({
          ready: false,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      });

    return () => {
      isActive = false;
    };
  }, [databaseReady]);

  return state;
};
