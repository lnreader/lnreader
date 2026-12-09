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
const WEBDAV_BACKUP_PASSWORD_KEY = 'lnreader_webdav_password';

const readPassword = async (): Promise<string> => {
  try {
    return (await SecureStore.getItemAsync(WEBDAV_BACKUP_PASSWORD_KEY)) ?? '';
  } catch {
    // Keystore entries can become unreadable after OS backup restore or lock-screen reset.
    return '';
  }
};

export const getWebDavConfig = async (): Promise<WebDavConfig | null> => {
  const stored = getMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);
  if (!stored?.url?.trim()) {
    return null;
  }
  const password = await readPassword();
  return {
    url: normalizeWebDavUrl(stored.url),
    remotePath: normalizeRemotePath(
      stored.remotePath || DEFAULT_WEBDAV_REMOTE_PATH,
    ),
    username: stored.username ?? '',
    password,
  };
};

export const saveWebDavConfig = async (config: WebDavConfig): Promise<void> => {
  const stored: WebDavStoredConfig = {
    url: normalizeWebDavUrl(config.url),
    remotePath: normalizeRemotePath(
      config.remotePath || DEFAULT_WEBDAV_REMOTE_PATH,
    ),
    username: config.username.trim(),
  };
  if (config.password) {
    await SecureStore.setItemAsync(WEBDAV_BACKUP_PASSWORD_KEY, config.password);
  } else {
    await SecureStore.deleteItemAsync(WEBDAV_BACKUP_PASSWORD_KEY);
  }
  setMMKVObject(WEBDAV_BACKUP_CONFIG, stored);
};

export const clearWebDavConfig = async (): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(WEBDAV_BACKUP_PASSWORD_KEY);
  } catch {
    // Best-effort cleanup if Keystore state is already invalid.
  }
  MMKVStorage.remove(WEBDAV_BACKUP_CONFIG);
};

export const useWebDavBackup = () => {
  const [storedConfig] =
    useMMKVObject<WebDavStoredConfig>(WEBDAV_BACKUP_CONFIG);

  const loadPassword = useCallback(() => readPassword(), []);

  const saveConfig = useCallback(async (config: WebDavConfig) => {
    await saveWebDavConfig(config);
  }, []);

  const clearConfig = useCallback(async () => {
    await clearWebDavConfig();
  }, []);

  return {
    config: storedConfig,
    isConfigured: Boolean(storedConfig?.url?.trim()),
    loadPassword,
    saveConfig,
    clearConfig,
  };
};
