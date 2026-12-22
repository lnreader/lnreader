import { createMMKV, deleteMMKV } from 'react-native-mmkv';

export const MMKVStorage = createMMKV();
export function getMMKVObject<T>(key: string) {
  const data = MMKVStorage.getString(key);
  if (data) {
    return JSON.parse(data) as T;
  }
  return undefined;
}

export function setMMKVObject<T>(key: string, obj: T) {
  MMKVStorage.set(key, JSON.stringify(obj));
}

/**
 * Sets many values without telling mounted hooks. Each `MMKVStorage.set` queues
 * a JavaScript task per mounted hook, so thousands of them hold up the app.
 * Only for keys that no open screen has to follow.
 */
export function setMMKVValuesQuietly(
  values: Record<string, string | boolean | number>,
) {
  const id = 'quiet-values';
  const staged = createMMKV({ id });
  try {
    for (const [key, value] of Object.entries(values)) {
      staged.set(key, value);
    }
    MMKVStorage.importAllFrom(staged);
  } finally {
    deleteMMKV(id);
  }
}
