import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { initializeInstalledPlugins } from '@plugins/pluginManager';
import { backgroundTasks } from '@services/backgroundTasks';

type AppServicesState = {
  ready: boolean;
  error?: Error;
};

let initializationPromise: Promise<void> | undefined;

const initializeAppServices = (): Promise<void> => {
  if (!initializationPromise) {
    initializationPromise = initializeInstalledPlugins()
      .then(async () => {
        await backgroundTasks.refresh();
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
    // Notification actions and system rescheduling can happen without a UI.
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') {
        void backgroundTasks.refresh().catch(() => undefined);
      }
    });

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
      subscription.remove();
    };
  }, [databaseReady]);

  return state;
};
