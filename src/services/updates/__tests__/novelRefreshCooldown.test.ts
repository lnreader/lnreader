import { MMKVStorage } from '@utils/mmkv/mmkv';
import {
  AUTO_REFRESH_COOLDOWN_MS,
  NOVEL_REFRESH_TIMESTAMPS_KEY,
  isNovelRecentlyRefreshed,
  markNovelRefreshed,
  resetRefreshCooldownCacheForTests,
} from '../novelRefreshCooldown';

const mockStore = new Map<string, string>();

jest.mock('@utils/mmkv/mmkv', () => ({
  MMKVStorage: {
    getString: jest.fn((key: string) => mockStore.get(key)),
    set: jest.fn((key: string, value: string) => {
      mockStore.set(key, value);
    }),
    remove: jest.fn((key: string) => {
      mockStore.delete(key);
    }),
  },
}));

describe('novelRefreshCooldown', () => {
  beforeEach(() => {
    mockStore.clear();
    resetRefreshCooldownCacheForTests();
    jest.clearAllMocks();
  });

  it('returns false when no refresh timestamp is stored', () => {
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', 10_000)).toBe(
      false,
    );
  });

  it('returns true within the cooldown window and false once expired', () => {
    const start = 1_000_000;
    markNovelRefreshed('plugin-a', '/novel/1', start);

    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', start)).toBe(true);
    expect(
      isNovelRecentlyRefreshed(
        'plugin-a',
        '/novel/1',
        start + AUTO_REFRESH_COOLDOWN_MS - 1,
      ),
    ).toBe(true);
    expect(
      isNovelRecentlyRefreshed(
        'plugin-a',
        '/novel/1',
        start + AUTO_REFRESH_COOLDOWN_MS,
      ),
    ).toBe(false);
  });

  it('returns false if the clock moved backward or stored JSON is malformed', () => {
    const start = 1_000_000;
    markNovelRefreshed('plugin-a', '/novel/1', start);
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', start - 1)).toBe(
      false,
    );

    resetRefreshCooldownCacheForTests();
    jest.mocked(MMKVStorage.getString).mockReturnValueOnce('{invalid-json');
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', start)).toBe(false);

    resetRefreshCooldownCacheForTests();
    jest.mocked(MMKVStorage.getString).mockReturnValueOnce('null');
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', start)).toBe(false);
  });

  it('isolates cooldowns by pluginId and novelPath and prunes expired entries', () => {
    const t0 = 1_000_000;
    markNovelRefreshed('plugin-a', '/novel/1', t0);
    markNovelRefreshed('plugin-b', '/novel/1', t0 + 100);

    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', t0 + 50)).toBe(
      true,
    );
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/2', t0 + 50)).toBe(
      false,
    );
    expect(isNovelRecentlyRefreshed('plugin-b', '/novel/1', t0 + 150)).toBe(
      true,
    );

    const later = t0 + AUTO_REFRESH_COOLDOWN_MS;
    markNovelRefreshed('plugin-a', '/novel/2', later);

    const stored = JSON.parse(
      mockStore.get(NOVEL_REFRESH_TIMESTAMPS_KEY) ?? '{}',
    );
    expect(stored).toEqual({
      'plugin-b\0/novel/1': t0 + 100,
      'plugin-a\0/novel/2': later,
    });
  });

  it('reuses the in-memory cache across reads and writes and prunes once expired', () => {
    const t0 = 1_000_000;
    mockStore.set(
      NOVEL_REFRESH_TIMESTAMPS_KEY,
      JSON.stringify({ 'plugin-a\0/novel/1': t0 }),
    );

    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/1', t0 + 10)).toBe(
      true,
    );
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/2', t0 + 10)).toBe(
      false,
    );
    markNovelRefreshed('plugin-a', '/novel/2', t0 + 100);
    expect(isNovelRecentlyRefreshed('plugin-a', '/novel/2', t0 + 150)).toBe(
      true,
    );
    expect(MMKVStorage.getString).toHaveBeenCalledTimes(1);

    const afterExpiry = t0 + AUTO_REFRESH_COOLDOWN_MS;
    markNovelRefreshed('plugin-a', '/novel/3', afterExpiry);
    expect(MMKVStorage.getString).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(mockStore.get(NOVEL_REFRESH_TIMESTAMPS_KEY) ?? '{}'),
    ).toEqual({
      'plugin-a\0/novel/2': t0 + 100,
      'plugin-a\0/novel/3': afterExpiry,
    });
  });

  it('prunes future entries after a backward clock jump between cached timestamps', () => {
    const t0 = 1_000_000;
    markNovelRefreshed('plugin-a', '/novel/1', t0);
    markNovelRefreshed('plugin-a', '/novel/2', t0 + 1_000);

    markNovelRefreshed('plugin-a', '/novel/3', t0 + 500);

    expect(
      JSON.parse(mockStore.get(NOVEL_REFRESH_TIMESTAMPS_KEY) ?? '{}'),
    ).toEqual({
      'plugin-a\0/novel/1': t0,
      'plugin-a\0/novel/3': t0 + 500,
    });
  });
});
