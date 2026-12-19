import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';
import { MMKVStorage } from '@utils/mmkv/mmkv';
import type { ProviderId } from './types';

// Earlier builds stored API keys together in an encrypted MMKV file.
// Open it only for existing installs, without creating another encryption key.
function legacyStore() {
  const encryptionKey = MMKVStorage.getString('SECURE_MMKV_ENCRYPTION_KEY');
  if (encryptionKey) {
    return createMMKV({ id: 'secure-api-keys', encryptionKey });
  }
}

// A background reader may discover an old key while the settings screen
// replaces or clears it. Finish the migration before accepting the next write.
let pending = Promise.resolve();
function serialize<T>(action: () => Promise<T>) {
  const result = pending.then(action);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

export function getProviderApiKey(provider: ProviderId): Promise<string> {
  if (provider === 'gtx') return Promise.resolve('');
  const key = 'TRANSLATE_API_KEY_' + provider;
  return serialize(async () => {
    const current = await SecureStore.getItemAsync(key);
    if (current !== null) return current;

    const legacy = legacyStore();
    const value = legacy?.getString(key);
    if (!value) return '';
    await SecureStore.setItemAsync(key, value);
    legacy?.remove(key);
    return value;
  });
}

export function setProviderApiKey(
  provider: ProviderId,
  value: string,
): Promise<void> {
  if (provider === 'gtx') return Promise.resolve();
  const key = 'TRANSLATE_API_KEY_' + provider;
  return serialize(async () => {
    if (value.trim()) {
      await SecureStore.setItemAsync(key, value.trim());
      legacyStore()?.remove(key);
    } else {
      // Clearing a key must not let an old copy reappear on the next read.
      legacyStore()?.remove(key);
      await SecureStore.deleteItemAsync(key);
    }
  });
}
