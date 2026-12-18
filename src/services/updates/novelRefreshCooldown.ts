import { MMKVStorage } from '@utils/mmkv/mmkv';

export const NOVEL_REFRESH_TIMESTAMPS_KEY = 'NOVEL_REFRESH_TIMESTAMPS';
export const AUTO_REFRESH_COOLDOWN_MS = 60 * 60 * 1000;

type RefreshTimestampMap = Record<string, number>;

const getNovelKey = (pluginId: string, novelPath: string): string =>
  `${pluginId}\0${novelPath}`;

const readTimestamps = (): RefreshTimestampMap => {
  try {
    const raw = MMKVStorage.getString(NOVEL_REFRESH_TIMESTAMPS_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as RefreshTimestampMap;
  } catch {
    return {};
  }
};

export const isNovelRecentlyRefreshed = (
  pluginId: string,
  novelPath: string,
  now: number = Date.now(),
  cooldownMs: number = AUTO_REFRESH_COOLDOWN_MS,
): boolean => {
  const last = readTimestamps()[getNovelKey(pluginId, novelPath)];
  return (
    typeof last === 'number' &&
    Number.isFinite(last) &&
    now - last >= 0 &&
    now - last < cooldownMs
  );
};

export const markNovelRefreshed = (
  pluginId: string,
  novelPath: string,
  now: number = Date.now(),
  cooldownMs: number = AUTO_REFRESH_COOLDOWN_MS,
): void => {
  const current = readTimestamps();
  const next: RefreshTimestampMap = {};
  for (const [key, ts] of Object.entries(current)) {
    if (
      typeof ts === 'number' &&
      Number.isFinite(ts) &&
      now - ts >= 0 &&
      now - ts < cooldownMs
    ) {
      next[key] = ts;
    }
  }
  next[getNovelKey(pluginId, novelPath)] = now;
  MMKVStorage.set(NOVEL_REFRESH_TIMESTAMPS_KEY, JSON.stringify(next));
};
