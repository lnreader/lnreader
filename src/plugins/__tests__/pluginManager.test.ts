import { AppState } from 'react-native';
import NativeFile from '@modules/native-file';
import { getEnabledRepositoriesFromDb } from '@database/queries/RepositoryQueries';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import {
  completeChallengeVerification,
  resetChallengeVerificationForTests,
  subscribeChallengeVerification,
  suppressSiteCheckForPlugin,
} from '../helpers/challengeVerification';
import {
  fetchPlugins,
  getPlugin,
  initializeInstalledPlugins,
  installPlugin,
  INSTALLED_PLUGINS_KEY,
  loadPlugin,
  reloadInstalledPlugins,
  REPOSITORY_CACHE_KEY,
  getFilterSuggestions,
} from '../pluginManager';
import type { PluginItem } from '../types';

jest.mock('@database/queries/RepositoryQueries', () => ({
  getEnabledRepositoriesFromDb: jest.fn().mockResolvedValue([]),
}));

jest.mock('@noble/ciphers/aes.js', () => ({
  gcm: jest.fn(),
}));

jest.mock('@noble/ciphers/utils.js', () => ({
  bytesToUtf8: jest.fn(),
  utf8ToBytes: jest.fn(),
}));

jest.mock('cheerio', () => ({
  load: jest.fn(),
}));

jest.mock('htmlparser2', () => ({
  Parser: jest.fn(),
}));

jest.mock('@hooks/persisted/useUserAgent', () => ({
  getUserAgent: () => 'LNReader test',
}));

jest.mock('@utils/mmkv/mmkv', () => ({
  getMMKVObject: jest.fn(),
  setMMKVObject: jest.fn(),
}));

const restoredPlugins = [
  { id: 'restored', name: 'Restored plugin' },
  { id: 'invalid', name: 'Invalid plugin' },
] as PluginItem[];

const pluginCode = (id: string) => `exports.default = {
  id: '${id}',
  name: '${id}',
  version: '1.0.0',
  site: 'https://example.com'
};`;

describe('fetchPlugins', () => {
  it('fetches only the repositories selected by the enabled-repository query', async () => {
    const repositoryUrl = 'https://example.com/plugins.min.json';
    const plugin = {
      id: 'available',
      name: 'Available plugin',
    } as PluginItem;
    jest
      .mocked(getEnabledRepositoriesFromDb)
      .mockResolvedValueOnce([{ id: 1, url: repositoryUrl, enabled: true }]);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [plugin],
    } as Response);

    await expect(fetchPlugins()).resolves.toEqual({
      plugins: [plugin],
      failedRepositories: [],
      complete: true,
    });

    expect(getEnabledRepositoriesFromDb).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(repositoryUrl);
    expect(setMMKVObject).toHaveBeenCalledWith(REPOSITORY_CACHE_KEY, {
      [repositoryUrl]: [plugin],
    });
    fetchSpy.mockRestore();
  });

  describe('when a repository cannot be reached', () => {
    const onlineUrl = 'https://online.example.com/plugins.min.json';
    const offlineUrl = 'https://offline.example.com/plugins.min.json';
    const disabledUrl = 'https://disabled.example.com/plugins.min.json';
    const onlinePlugin = { id: 'online', name: 'Online' } as PluginItem;
    const cachedPlugin = { id: 'cached', name: 'Cached' } as PluginItem;
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.mocked(getEnabledRepositoriesFromDb).mockResolvedValueOnce([
        { id: 1, url: onlineUrl, enabled: true },
        { id: 2, url: offlineUrl, enabled: true },
      ]);
      fetchSpy = jest
        .spyOn(global, 'fetch')
        .mockImplementation(async url =>
          url === onlineUrl
            ? ({ ok: true, json: async () => [onlinePlugin] } as Response)
            : Promise.reject(new TypeError('Network request failed')),
        );
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it('falls back to its cached listing and reports it as failed', async () => {
      jest.mocked(getMMKVObject).mockReturnValueOnce({
        [offlineUrl]: [cachedPlugin],
        [disabledUrl]: [{ id: 'gone' }],
      });

      const result = await fetchPlugins();

      expect(result.failedRepositories).toEqual([offlineUrl]);
      expect(result.complete).toBe(true);
      expect(result.plugins).toEqual(
        expect.arrayContaining([onlinePlugin, cachedPlugin]),
      );
      expect(setMMKVObject).toHaveBeenCalledWith(REPOSITORY_CACHE_KEY, {
        [onlineUrl]: [onlinePlugin],
        [offlineUrl]: [cachedPlugin],
      });
    });

    it('reports an incomplete result when nothing is cached', async () => {
      jest.mocked(getMMKVObject).mockReturnValueOnce(undefined);

      const result = await fetchPlugins();

      expect(result).toEqual({
        plugins: [onlinePlugin],
        failedRepositories: [offlineUrl],
        complete: false,
      });
    });

    it('treats an error response as a failure', async () => {
      fetchSpy.mockImplementation(
        async () => ({ ok: false, status: 503 }) as Response,
      );
      jest.mocked(getMMKVObject).mockReturnValueOnce(undefined);

      const result = await fetchPlugins();

      expect(result.failedRepositories).toEqual([onlineUrl, offlineUrl]);
      expect(result.plugins).toEqual([]);
    });
  });
});

describe('reloadInstalledPlugins', () => {
  it('loads restored bundles and removes registry entries that cannot load', async () => {
    jest.mocked(getMMKVObject).mockReturnValueOnce(restoredPlugins);
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/restored/index.js')) {
        return `exports.default = {
          id: 'restored',
          name: 'Restored plugin',
          version: '1.0.0',
          site: 'https://example.com'
        };`;
      }
      throw new Error('Missing plugin bundle');
    });

    await expect(reloadInstalledPlugins()).resolves.toEqual(['invalid']);

    expect(getPlugin('restored')).toMatchObject({
      id: 'restored',
      version: '1.0.0',
    });
    expect(getPlugin('invalid')).toBeUndefined();
    expect(setMMKVObject).toHaveBeenCalledWith(INSTALLED_PLUGINS_KEY, [
      restoredPlugins[0],
    ]);
  });
});

describe('initializeInstalledPlugins', () => {
  it('migrates a legacy bundle into internal storage before loading it', async () => {
    const plugin = {
      id: 'legacy',
      name: 'Legacy plugin',
      url: 'https://example.com/legacy.js',
    } as PluginItem;
    jest.mocked(getMMKVObject).mockReturnValueOnce([plugin]);
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(
        async path => path === '/mock/external/Plugins/legacy/index.js',
      );
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/legacy/index.js')) {
        return pluginCode('legacy');
      }
      throw new Error('Missing plugin bundle');
    });
    const fetchSpy = jest.spyOn(global, 'fetch');
    fetchSpy.mockClear();

    await initializeInstalledPlugins();

    expect(NativeFile.mkdir).toHaveBeenCalledWith(
      '/mock/documents/Plugins/legacy',
    );
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/mock/documents/Plugins/legacy/index.js',
      pluginCode('legacy'),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getPlugin('legacy')).toMatchObject({ id: 'legacy' });
  });

  it('downloads a replacement when the installed bundle is missing', async () => {
    const plugin = {
      id: 'missing',
      name: 'Missing plugin',
      url: 'https://example.com/missing.js',
    } as PluginItem;
    jest.mocked(getMMKVObject).mockReturnValue([plugin]);
    jest.mocked(NativeFile.exists).mockResolvedValue(false);
    jest
      .mocked(NativeFile.readFile)
      .mockRejectedValue(new Error('Missing plugin bundle'));
    jest.spyOn(global, 'fetch').mockResolvedValue({
      text: async () => pluginCode('missing'),
    } as Response);

    await initializeInstalledPlugins();

    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/mock/documents/Plugins/missing/index.js',
      pluginCode('missing'),
    );
    expect(getPlugin('missing')).toMatchObject({ id: 'missing' });
  });

  it('drops a replacement download when the plugin was removed meanwhile', async () => {
    const plugin = {
      id: 'removed',
      name: 'Removed plugin',
      url: 'https://example.com/removed.js',
    } as PluginItem;
    // Installed when startup begins, removed by the time the download ends.
    jest
      .mocked(getMMKVObject)
      .mockReturnValueOnce([plugin])
      .mockReturnValue([]);
    jest.mocked(NativeFile.exists).mockResolvedValue(false);
    jest
      .mocked(NativeFile.readFile)
      .mockRejectedValue(new Error('Missing plugin bundle'));
    jest.spyOn(global, 'fetch').mockResolvedValue({
      text: async () => pluginCode('removed'),
    } as Response);
    jest.mocked(NativeFile.writeFile).mockClear();

    await initializeInstalledPlugins();

    expect(NativeFile.writeFile).not.toHaveBeenCalled();
    expect(getPlugin('removed')).toBeUndefined();
  });
});

describe('installPlugin', () => {
  it('does not register a plugin when its bundle cannot be persisted', async () => {
    const plugin = {
      id: 'write-failure',
      name: 'Write failure',
      url: 'https://example.com/write-failure.js',
    } as PluginItem;
    jest.spyOn(global, 'fetch').mockResolvedValue({
      text: async () => pluginCode('write-failure'),
    } as Response);
    jest
      .mocked(NativeFile.mkdir)
      .mockRejectedValueOnce(new Error('Directory could not be created'));

    await expect(installPlugin(plugin)).rejects.toThrow(
      'Directory could not be created',
    );
    expect(getPlugin('write-failure')).toBeUndefined();
  });
});

describe('installPlugin download timeout', () => {
  afterEach(() => jest.useRealTimers());

  it('gives up on a download that never answers instead of hanging', async () => {
    jest.useFakeTimers();
    const plugin = {
      id: 'stalled',
      name: 'Stalled plugin',
      url: 'https://example.com/stalled.js',
    } as PluginItem;
    jest.spyOn(global, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        }),
    );

    const outcome = installPlugin(plugin).then(
      () => 'resolved',
      (error: Error) => error.message,
    );
    await jest.advanceTimersByTimeAsync(15000);

    await expect(outcome).resolves.toBe('aborted');
    expect(getPlugin('stalled')).toBeUndefined();
  });
});

describe('getFilterSuggestions', () => {
  it('returns no suggestions for a plugin without the optional method', async () => {
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValue(pluginCode('no-suggestions'));

    await expect(
      getFilterSuggestions('no-suggestions', 'genres', 'abc'),
    ).resolves.toEqual([]);
  });

  it('delegates to the plugin method when present', async () => {
    jest.mocked(NativeFile.readFile).mockResolvedValue(`exports.default = {
      id: 'suggestions',
      name: 'Suggestions',
      version: '1.0.0',
      site: 'https://example.com',
      getFilterSuggestions: async (filterKey, query) => [
        { label: filterKey + ':' + query, value: query },
      ]
    };`);

    await expect(
      getFilterSuggestions('suggestions', 'genres', 'abc'),
    ).resolves.toEqual([{ label: 'genres:abc', value: 'abc' }]);
  });
});

describe('@libs/pluginError bridge', () => {
  it('exposes PluginError, createPluginError, httpError, checkResponse, assertNoChallenge, and isPluginError to plugins', async () => {
    jest.mocked(NativeFile.readFile).mockResolvedValueOnce(`
      const {
        PluginError,
        createPluginError,
        httpError,
        checkResponse,
        assertNoChallenge,
        isPluginError,
      } = require('@libs/pluginError');

      exports.default = {
        id: 'plugin-error-bridge',
        name: 'PluginError Bridge',
        version: '1.0.0',
        site: 'https://example.com',
        popularNovels: async () => {
          throw createPluginError(PluginError.EmptyContent, {
            message: 'No novels found',
          });
        },
        parseNovel: async mode => {
          if (mode === 'search-404') {
            checkResponse(
              { ok: false, status: 404, url: 'https://example.com/s' },
              { search: true },
            );
            return { name: 'empty-search', path: 's' };
          }
          if (mode === 'search-429') {
            checkResponse(
              { ok: false, status: 429, url: 'https://example.com/s' },
              { search: true },
            );
          }
          checkResponse(
            { ok: false, status: 404, url: 'https://example.com/n' },
            { notFoundCode: PluginError.NovelNotFound },
          );
        },
        parseChapter: async mode => {
          if (mode === '429') {
            throw httpError(429);
          }
          if (mode === 'challenge') {
            assertNoChallenge('<title>Just a moment...</title>');
          }
          return String(isPluginError(httpError(403)));
        },
      };
    `);

    const plugin = await loadPlugin('plugin-error-bridge');
    expect(plugin).toBeDefined();

    await expect(plugin!.popularNovels(1)).rejects.toMatchObject({
      message: 'No novels found',
      code: 'No readable content was found.',
    });

    await expect(plugin!.parseNovel('n')).rejects.toMatchObject({
      status: 404,
      code: 'Novel not found (404), it may have been removed from this source.',
    });

    await expect(plugin!.parseNovel('search-404')).resolves.toMatchObject({
      name: 'empty-search',
    });

    await expect(plugin!.parseNovel('search-429')).rejects.toMatchObject({
      status: 429,
      code: 'Too many requests (429). Please try again later.',
    });

    await expect(plugin!.parseChapter('429')).rejects.toMatchObject({
      status: 429,
      code: 'Too many requests (429). Please try again later.',
    });

    await expect(plugin!.parseChapter('challenge')).rejects.toMatchObject({
      status: 403,
      code: 'Captcha error, please open in webview',
    });

    await expect(plugin!.parseChapter('ok')).resolves.toBe('true');
  });

  it('keeps popularNovels and searchNovels interactive even when background site checks are suppressed for the plugin', async () => {
    jest.mocked(NativeFile.readFile).mockResolvedValueOnce(`
      const { fetchApi } = require('@libs/fetch');

      exports.default = {
        id: 'site-check-plugin',
        name: 'Site Check Plugin',
        version: '1.0.0',
        site: 'https://example.com',
        popularNovels: async () => {
          const res = await fetchApi('https://example.com/popular');
          return [{ name: await res.text(), path: '/p' }];
        },
        searchNovels: async term => {
          const res = await fetchApi('https://example.com/search?q=' + term);
          return [{ name: await res.text(), path: '/s' }];
        },
        parseNovel: async () => {
          const res = await fetchApi('https://example.com/novel');
          return { id: undefined, name: await res.text(), path: '/n', chapters: [] };
        },
      };
    `);

    const plugin = await loadPlugin('site-check-plugin');
    expect(plugin).toBeDefined();

    const prevAppState = AppState.currentState;
    Object.defineProperty(AppState, 'currentState', {
      value: 'active',
      configurable: true,
    });
    resetChallengeVerificationForTests();

    const seen: string[] = [];
    const unsubscribe = subscribeChallengeVerification(req => {
      if (!req) return;
      seen.push(req.url);
      Promise.resolve().then(() => completeChallengeVerification(req.id, true));
    });

    const originalFetch = globalThis.fetch;
    let passedChallenge = false;
    const challengeResp = (url: string) => ({
      status: 403,
      url,
      ok: false,
      headers: {
        get: (k: string) => {
          const lower = k.toLowerCase();
          if (lower === 'cf-mitigated') return 'challenge';
          if (lower === 'server') return 'cloudflare';
          return null;
        },
      },
      text: async () => 'challenge',
      clone: () => challengeResp(url),
    });
    const okResp = (url: string, body: string) => ({
      status: 200,
      url,
      ok: true,
      headers: { get: () => null },
      text: async () => body,
      clone: () => okResp(url, body),
    });
    globalThis.fetch = jest.fn(async (url: string) => {
      if (!passedChallenge) {
        return challengeResp(url);
      }
      return okResp(url, url.includes('popular') ? 'Popular OK' : 'Search OK');
    }) as unknown as typeof fetch;

    const release = suppressSiteCheckForPlugin('site-check-plugin');
    try {
      // Direct parseNovel during active suppression must NOT trigger challenge verification
      const novelRes = await plugin!.parseNovel('/novel');
      expect(novelRes.name).toBe('challenge');
      expect(seen).toHaveLength(0);

      // popularNovels & searchNovels must enter interactive verification despite suppression
      globalThis.fetch = jest.fn(async (url: string) => {
        if (seen.length === 0) {
          return challengeResp(url);
        }
        passedChallenge = true;
        return okResp(
          url,
          url.includes('popular') ? 'Popular OK' : 'Search OK',
        );
      }) as unknown as typeof fetch;

      await expect(plugin!.popularNovels(1)).resolves.toEqual([
        { name: 'Popular OK', path: '/p' },
      ]);
      expect(seen).toEqual(['https://example.com/popular']);

      seen.length = 0;
      passedChallenge = false;
      await expect(plugin!.searchNovels('term', 1)).resolves.toEqual([
        { name: 'Search OK', path: '/s' },
      ]);
      expect(seen).toEqual(['https://example.com/search?q=term']);
    } finally {
      release();
      unsubscribe();
      resetChallengeVerificationForTests();
      globalThis.fetch = originalFetch;
      Object.defineProperty(AppState, 'currentState', {
        value: prevAppState,
        configurable: true,
      });
    }
  });
});
