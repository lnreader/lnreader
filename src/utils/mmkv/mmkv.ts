import { createMMKV } from 'react-native-mmkv';

export const MMKVStorage = createMMKV();
// Never delete this instance: createMMKV leaves AppState listeners on it, and
// they crash the app on its next foreground if the native storage is gone.
const quietValues = createMMKV({ id: 'quiet-values' });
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
  // The app may have been killed during an earlier import.
  quietValues.clearAll();
  try {
    for (const [key, value] of Object.entries(values)) {
      quietValues.set(key, value);
    }
    MMKVStorage.importAllFrom(quietValues);
  } finally {
    quietValues.clearAll();
  }
}
