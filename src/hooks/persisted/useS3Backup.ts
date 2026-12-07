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

export const getS3Config = async (): Promise<S3Config | null> => {
  const stored = getMMKVObject<S3StoredConfig>(S3_BACKUP_CONFIG);
  if (
    !stored?.endpoint?.trim() ||
    !stored?.bucket?.trim() ||
    !stored?.accessKeyId?.trim()
  ) {
    return null;
  }
  const secretAccessKey =
    (await SecureStore.getItemAsync(S3_BACKUP_SECRET_KEY)) ?? '';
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
    secretAccessKey,
  };
};

export const saveS3Config = async (config: S3Config): Promise<void> => {
  const stored: S3StoredConfig = {
    endpoint: config.endpoint.trim(),
    region: config.region.trim() || DEFAULT_S3_REGION,
    bucket: config.bucket.trim(),
    prefix: normalizeS3Prefix(config.prefix),
    accessKeyId: config.accessKeyId.trim(),
    forcePathStyle: config.forcePathStyle,
  };
  await SecureStore.setItemAsync(S3_BACKUP_SECRET_KEY, config.secretAccessKey);
  setMMKVObject(S3_BACKUP_CONFIG, stored);
};

export const clearS3Config = async (): Promise<void> => {
  await SecureStore.deleteItemAsync(S3_BACKUP_SECRET_KEY);
  MMKVStorage.remove(S3_BACKUP_CONFIG);
};

export const useS3Backup = () => {
  const [storedConfig] = useMMKVObject<S3StoredConfig>(S3_BACKUP_CONFIG);

  const loadSecretAccessKey = useCallback(
    async () => (await SecureStore.getItemAsync(S3_BACKUP_SECRET_KEY)) ?? '',
    [],
  );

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
      storedConfig?.accessKeyId?.trim(),
    ),
    loadSecretAccessKey,
    saveConfig,
    clearConfig,
  };
};
