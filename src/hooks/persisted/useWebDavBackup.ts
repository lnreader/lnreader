import * as SecureStore from 'expo-secure-store';
import { useCallback } from 'react';
import { useMMKVObject } from 'react-native-mmkv';
import {
  DEFAULT_WEBDAV_REMOTE_PATH,
  normalizeRemotePath,
  normalizeWebDavUrl,
} from '@api/webdav';
import type { WebDavConfig, WebDavStoredConfig } from '@api/webdav/types';
import { MMKVStorage, getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';

export const WEBDAV_BACKUP_CONFIG = 'WEBDAV_BACKUP_CONFIG';
const WEBDAV_BACKUP_PASSWORD_KEY_PREFIX = 'lnreader_webdav_password_';

const getPasswordKey = (configVersion: number): string =>
  `${WEBDAV_BACKUP_PASSWORD_KEY_PREFIX}${configVersion}`;

const readPassword = async (configVersion: number): Promise<string> => {
  try {
    return (
      (await SecureStore.getItemAsync(getPasswordKey(configVersion))) ?? ''
    );
  } catch {
    // Keystore entries can become unreadable after OS backup restore or lock-screen reset.
    return '';
  }
};

const deletePassword = async (configVersion: number): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(getPasswordKey(configVersion));
  } catch {
    // Best-effort cleanup if Keystore state is already invalid.
  }
};

export type WebDavResolvedConfig = WebDavConfig & { configVersion: number };

export const getWebDavConfig =
  async (): Promise<WebDavResolvedConfig | null> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stored = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
      if (!stored?.url?.trim() || typeof stored.configVersion !== 'number') {
        return null;
      }
      const password = await readPassword(stored.configVersion);
      const current = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
      if (current?.configVersion !== stored.configVersion) {
        continue;
      }
      return {
        url: normalizeWebDavUrl(stored.url),
        remotePath: normalizeRemotePath(
          stored.remotePath || DEFAULT_WEBDAV_REMOTE_PATH,
        ),
        username: stored.username ?? '',
        configVersion: stored.configVersion,
        password,
      };
    }
    return null;
  };

export const saveWebDavConfig = async (config: WebDavConfig): Promise<void> => {
  const previous = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
  const configVersion = Math.max(
    Date.now(),
    (previous?.configVersion ?? 0) + 1,
  );
  const stored: WebDavStoredConfig = {
    url: normalizeWebDavUrl(config.url),
    remotePath: normalizeRemotePath(
      config.remotePath || DEFAULT_WEBDAV_REMOTE_PATH,
    ),
    username: config.username.trim(),
    configVersion,
  };
  if (config.password) {
    await SecureStore.setItemAsync(
      getPasswordKey(configVersion),
      config.password,
    );
  }
  setMMKVObject(WEBDAV_BACKUP_CONFIG, stored);
  if (
    typeof previous?.configVersion === 'number' &&
    previous.configVersion !== configVersion
  ) {
    await deletePassword(previous.configVersion);
  }
};

export const clearWebDavConfig = async (): Promise<void> => {
  const previous = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
  MMKVStorage.remove(WEBDAV_BACKUP_CONFIG);
  if (typeof previous?.configVersion === 'number') {
    await deletePassword(previous.configVersion);
  }
};

export const useWebDavBackup = () => {
  const [storedConfig] =
    useMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);

  const loadPassword = useCallback(() => {
    const stored = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
    if (typeof stored?.configVersion !== 'number') {
      return Promise.resolve('');
    }
    return readPassword(stored.configVersion);
  }, []);

  const saveConfig = useCallback(async (config: WebDavConfig) => {
    await saveWebDavConfig(config);
  }, []);

  const clearConfig = useCallback(async () => {
    await clearWebDavConfig();
  }, []);

  return {
    config: storedConfig,
    isConfigured: Boolean(
      storedConfig?.url?.trim() &&
      typeof storedConfig?.configVersion === 'number',
    ),
    loadPassword,
    saveConfig,
    clearConfig,
  };
};
