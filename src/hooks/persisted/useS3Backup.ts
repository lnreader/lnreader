import * as SecureStore from 'expo-secure-store';
import { useCallback } from 'react';
import { useMMKVObject } from 'react-native-mmkv';
import {
  DEFAULT_S3_PREFIX,
  DEFAULT_S3_REGION,
  normalizeS3Prefix,
} from '@api/s3';
import type { S3Config, S3StoredConfig } from '@api/s3/types';
import { MMKVStorage, getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';

export const S3_BACKUP_CONFIG = 'S3_BACKUP_CONFIG';
const S3_BACKUP_SECRET_KEY = 'lnreader_s3_secret_key';

const readSecretAccessKey = async (): Promise<string> => {
  try {
    return (await SecureStore.getItemAsync(S3_BACKUP_SECRET_KEY)) ?? '';
  } catch {
    // Keystore entries can become unreadable after OS backup restore or lock-screen reset.
    return '';
  }
};

export type S3ResolvedConfig = S3Config & { configVersion: number };

export const getS3Config = async (): Promise<S3ResolvedConfig | null> => {
  const stored = getMMKVObject<S3StoredConfig>(S3_BACKUP_CONFIG);
  if (
    !stored?.endpoint?.trim() ||
    !stored?.bucket?.trim() ||
    !stored?.accessKeyId?.trim() ||
    typeof stored.configVersion !== 'number'
  ) {
    return null;
  }
  const secretAccessKey = await readSecretAccessKey();
  if (!secretAccessKey) {
    return null;
  }
  return {
    endpoint: stored.endpoint.trim(),
    region: stored.region?.trim() || DEFAULT_S3_REGION,
    bucket: stored.bucket.trim(),
    prefix: normalizeS3Prefix(stored.prefix ?? DEFAULT_S3_PREFIX),
    accessKeyId: stored.accessKeyId.trim(),
    forcePathStyle: stored.forcePathStyle ?? true,
    configVersion: stored.configVersion,
    secretAccessKey,
  };
};

export const saveS3Config = async (config: S3Config): Promise<void> => {
  const previous = getMMKVObject<S3StoredConfig>(S3_BACKUP_CONFIG);
  const configVersion = Math.max(
    Date.now(),
    (previous?.configVersion ?? 0) + 1,
  );
  const stored: S3StoredConfig = {
    endpoint: config.endpoint.trim(),
    region: config.region.trim() || DEFAULT_S3_REGION,
    bucket: config.bucket.trim(),
    prefix: normalizeS3Prefix(config.prefix),
    accessKeyId: config.accessKeyId.trim(),
    forcePathStyle: config.forcePathStyle,
    configVersion,
  };
  await SecureStore.setItemAsync(S3_BACKUP_SECRET_KEY, config.secretAccessKey);
  setMMKVObject(S3_BACKUP_CONFIG, stored);
};

export const clearS3Config = async (): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(S3_BACKUP_SECRET_KEY);
  } catch {
    // Best-effort cleanup if Keystore state is already invalid.
  }
  MMKVStorage.remove(S3_BACKUP_CONFIG);
};

export const useS3Backup = () => {
  const [storedConfig] = useMMKVObject<S3StoredConfig>(S3_BACKUP_CONFIG);

  const loadSecretAccessKey = useCallback(() => readSecretAccessKey(), []);

  const saveConfig = useCallback(async (config: S3Config) => {
    await saveS3Config(config);
  }, []);

  const clearConfig = useCallback(async () => {
    await clearS3Config();
  }, []);

  return {
    config: storedConfig,
    isConfigured: Boolean(
      storedConfig?.endpoint?.trim() &&
      storedConfig?.bucket?.trim() &&
      storedConfig?.accessKeyId?.trim() &&
      typeof storedConfig?.configVersion === 'number',
    ),
    loadSecretAccessKey,
    saveConfig,
    clearConfig,
  };
};
