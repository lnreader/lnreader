import { MMKVStorage } from '@utils/mmkv/mmkv';

export const NOVEL_REFRESH_TIMESTAMPS_KEY = 'NOVEL_REFRESH_TIMESTAMPS';
export const AUTO_REFRESH_COOLDOWN_MS = 60 * 60 * 1000;

type RefreshTimestampMap = Record<string, number>;

let cachedTimestamps: RefreshTimestampMap | null = null;
let oldestTimestamp = Infinity;

const getNovelKey = (pluginId: string, novelPath: string): string =>
  `${pluginId}\0${novelPath}`;

const isWithinCooldown = (ts: unknown, now: number): ts is number =>
  typeof ts === 'number' &&
  Number.isFinite(ts) &&
  now - ts >= 0 &&
  now - ts < AUTO_REFRESH_COOLDOWN_MS;

const loadTimestamps = (): RefreshTimestampMap => {
  if (cachedTimestamps !== null) {
    return cachedTimestamps;
  }
  const map: RefreshTimestampMap = {};
  let minTs = Infinity;
  try {
    const raw = MMKVStorage.getString(NOVEL_REFRESH_TIMESTAMPS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, ts] of Object.entries(parsed)) {
          if (typeof ts === 'number' && Number.isFinite(ts)) {
            map[key] = ts;
            if (ts < minTs) {
              minTs = ts;
            }
          }
        }
      }
    }
  } catch {
    // Ignore malformed persisted JSON and start fresh.
  }
  cachedTimestamps = map;
  oldestTimestamp = minTs;
  return map;
};

export const isNovelRecentlyRefreshed = (
  pluginId: string,
  novelPath: string,
  now: number = Date.now(),
): boolean => {
  const last = loadTimestamps()[getNovelKey(pluginId, novelPath)];
  return isWithinCooldown(last, now);
};

export const markNovelRefreshed = (
  pluginId: string,
  novelPath: string,
  now: number = Date.now(),
): void => {
  const timestamps = loadTimestamps();
  if (
    now < oldestTimestamp ||
    now - oldestTimestamp >= AUTO_REFRESH_COOLDOWN_MS
  ) {
    let minTs = Infinity;
    for (const key of Object.keys(timestamps)) {
      const ts = timestamps[key];
      if (!isWithinCooldown(ts, now)) {
        delete timestamps[key];
      } else if (ts < minTs) {
        minTs = ts;
      }
    }
    oldestTimestamp = minTs;
  }
  timestamps[getNovelKey(pluginId, novelPath)] = now;
  if (now < oldestTimestamp) {
    oldestTimestamp = now;
  }
  MMKVStorage.set(NOVEL_REFRESH_TIMESTAMPS_KEY, JSON.stringify(timestamps));
};

export const resetRefreshCooldownCacheForTests = (): void => {
  cachedTimestamps = null;
  oldestTimestamp = Infinity;
};
