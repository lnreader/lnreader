import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { MMKVStorage } from '@utils/mmkv/mmkv';
import { checkForForkUpdate, type AppRelease } from './forkRelease';

const LAST_CHECK = 'TRANSLATION_LAST_UPDATE_CHECK';
const SKIPPED = 'TRANSLATION_SKIPPED_UPDATE';
const INTERVAL = 60 * 60 * 1000;

export const useForkUpdateChecker = () => {
  const [latestRelease, setLatestRelease] = useState<AppRelease>();
  const [ignoredVersion, setIgnoredVersion] = useState(() =>
    MMKVStorage.getString(SKIPPED),
  );

  const ignoreVersion = useCallback((tag: string) => {
    MMKVStorage.set(SKIPPED, tag);
    setIgnoredVersion(tag);
  }, []);

  useEffect(() => {
    let mounted = true;
    const check = async () => {
      const elapsed = Date.now() - (MMKVStorage.getNumber(LAST_CHECK) ?? 0);
      if (elapsed >= 0 && elapsed < INTERVAL) return;
      try {
        const release = await checkForForkUpdate();
        if (!mounted) return;
        MMKVStorage.set(LAST_CHECK, Date.now());
        setLatestRelease(release ?? undefined);
      } catch {
        // Offline and unfinished releases can retry when the app returns.
      }
    };
    void check();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void check();
    });
    return () => {
      mounted = false;
      listener.remove();
    };
  }, []);

  return {
    latestRelease,
    isNewVersion: !!latestRelease && latestRelease.tag_name !== ignoredVersion,
    ignoreVersion,
  };
};
