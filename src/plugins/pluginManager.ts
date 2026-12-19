import { gcm } from '@noble/ciphers/aes.js';
import { utf8ToBytes, bytesToUtf8 } from '@noble/ciphers/utils.js';
import dayjs from 'dayjs';
import { load } from 'cheerio';
import { Parser } from 'htmlparser2';
import reverse from 'lodash-es/reverse';
import uniqBy from 'lodash-es/uniqBy';
import { encode, decode } from 'urlencode';

import { getEnabledRepositoriesFromDb } from '@database/queries/RepositoryQueries';
import { getUserAgent } from '@hooks/persisted/useUserAgent';
import { newer } from '@utils/compareVersion';
import NativeFile from '@modules/native-file';
import { LEGACY_PLUGIN_STORAGE, PLUGIN_STORAGE } from '@utils/Storages';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import { INSTALLED_PLUGINS_KEY } from './constants';

import {
  store,
  Storage,
  LocalStorage,
  SessionStorage,
} from './helpers/storage';
import { NovelStatus, Plugin, PluginItem } from './types';
import { defaultCover } from './helpers/constants';
import {
  downloadFile,
  fetchApi,
  FetchInit,
  fetchProto,
  fetchText,
} from './helpers/fetch';
import { withInteractiveSiteCheck } from './helpers/challengeVerification';
import {
  fetchViaWebviewForSite,
  HiddenWebviewFetchOptions,
} from './helpers/hiddenWebview';
import { FilterOption, FilterTypes } from './types/filterTypes';
import { isUrlAbsolute } from './helpers/isAbsoluteUrl';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  httpError,
  isChallengeHtml,
  isPluginError,
} from './helpers/pluginError';

const packages: Record<string, any> = {
  'htmlparser2': { Parser },
  'cheerio': { load },
  'dayjs': dayjs,
  'urlencode': { encode, decode },
  '@libs/novelStatus': { NovelStatus },
  '@libs/pluginError': {
    PluginError,
    createPluginError,
    httpError,
    checkResponse,
    isChallengeHtml,
    assertNoChallenge,
    isPluginError,
  },
  '@libs/fetch': { fetchApi, fetchText, fetchProto },
  '@libs/isAbsoluteUrl': { isUrlAbsolute },
  '@libs/filterInputs': { FilterTypes },
  '@libs/defaultCover': { defaultCover },
  '@libs/aes': { gcm },
  '@libs/utils': { utf8ToBytes, bytesToUtf8 },
};

const initPlugin = (pluginId: string, rawCode: string) => {
  try {
    const _require = (packageName: string) => {
      if (packageName === '@libs/storage') {
        return {
          storage: new Storage(pluginId),
          localStorage: new LocalStorage(pluginId),
          sessionStorage: new SessionStorage(pluginId),
        };
      }
      if (packageName === '@libs/fetch') {
        return {
          fetchApi: (url: string, init?: FetchInit) =>
            fetchApi(url, init, pluginId),
          fetchText: (url: string, init?: FetchInit, encoding?: string) =>
            fetchText(url, init, encoding, pluginId),
          fetchProto,
          fetchViaWebview: (
            url: string,
            options?: HiddenWebviewFetchOptions,
          ) => {
            const site = plugins[pluginId]?.site;
            return fetchViaWebviewForSite(url, site, options, pluginId);
          },
        };
      }
      return packages[packageName];
    };
    const plugin: Plugin = Function(
      'require',
      'module',
      `const exports = module.exports = {};
      ${rawCode};
      return exports.default`,
    )(_require, {});

    if (!plugin.imageRequestInit) {
      plugin.imageRequestInit = {
        headers: { 'User-Agent': getUserAgent() },
      };
    } else {
      if (!plugin.imageRequestInit.headers) {
        plugin.imageRequestInit.headers = {};
      }

      const hasUserAgent = Object.keys(plugin.imageRequestInit.headers).some(
        header => header.toLowerCase() === 'user-agent',
      );

      if (!hasUserAgent) {
        plugin.imageRequestInit.headers['User-Agent'] = getUserAgent();
      }
    }

    if (typeof plugin.popularNovels === 'function') {
      const originalPopularNovels = plugin.popularNovels.bind(plugin);
      plugin.popularNovels = (...args) =>
        withInteractiveSiteCheck(pluginId, () =>
          originalPopularNovels(...args),
        );
    }
    if (typeof plugin.searchNovels === 'function') {
      const originalSearchNovels = plugin.searchNovels.bind(plugin);
      plugin.searchNovels = (...args) =>
        withInteractiveSiteCheck(pluginId, () => originalSearchNovels(...args));
    }

    return plugin;
  } catch {
    return undefined;
  }
};

const plugins: Record<string, Plugin | undefined> = {};
export { INSTALLED_PLUGINS_KEY } from './constants';
const PLUGIN_FILES = ['custom.js', 'custom.css', 'index.js'] as const;

// v2.1.0 stored plugin bundles in getExternalFilesDir(), which can be unavailable
// on some Android devices and leave installed plugin metadata without its bundle.
// Copy legacy bundles into reliable internal storage, retaining the originals so
// an interrupted migration can be retried safely on the next launch.
const migrateLegacyPluginFiles = async (pluginId: string) => {
  if (LEGACY_PLUGIN_STORAGE === PLUGIN_STORAGE) {
    return;
  }

  const legacyIndexPath = `${LEGACY_PLUGIN_STORAGE}/${pluginId}/index.js`;
  const pluginIndexPath = `${PLUGIN_STORAGE}/${pluginId}/index.js`;
  if (
    (await NativeFile.exists(pluginIndexPath)) ||
    !(await NativeFile.exists(legacyIndexPath))
  ) {
    return;
  }

  const pluginDir = `${PLUGIN_STORAGE}/${pluginId}`;
  await NativeFile.mkdir(pluginDir);
  for (const filename of PLUGIN_FILES) {
    const legacyPath = `${LEGACY_PLUGIN_STORAGE}/${pluginId}/${filename}`;
    if (await NativeFile.exists(legacyPath)) {
      const destinationPath = `${pluginDir}/${filename}`;
      await NativeFile.writeFile(
        destinationPath,
        await NativeFile.readFile(legacyPath),
      );
    }
  }
};

const PLUGIN_DOWNLOAD_TIMEOUT_MS = 15 * 1000;

const installPlugin = async (
  _plugin: PluginItem,
  // Asked again once the download is done, because the user may have removed
  // the plugin while it was still running.
  isStillWanted: () => boolean = () => true,
): Promise<Plugin | undefined> => {
  // Without a limit, a stalled connection would hang this forever, and with it
  // the app's startup when a missing plugin is re-downloaded there.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    PLUGIN_DOWNLOAD_TIMEOUT_MS,
  );
  let rawCode: string;
  try {
    rawCode = await fetch(_plugin.url, {
      headers: { 'pragma': 'no-cache', 'cache-control': 'no-cache' },
      signal: controller.signal,
    }).then(res => res.text());
  } finally {
    clearTimeout(timer);
  }
  const plugin = initPlugin(_plugin.id, rawCode);
  if (!plugin || !isStillWanted()) {
    return undefined;
  }
  let currentPlugin = plugins[plugin.id];
  if (!currentPlugin || newer(plugin.version, currentPlugin.version)) {
    // save plugin code;
    const pluginDir = `${PLUGIN_STORAGE}/${plugin.id}`;
    await NativeFile.mkdir(pluginDir);
    const pluginPath = pluginDir + '/index.js';
    const customJSPath = pluginDir + '/custom.js';
    const customCSSPath = pluginDir + '/custom.css';
    if (_plugin.customJS) {
      await downloadFile(_plugin.customJS, customJSPath);
    } else if (await NativeFile.exists(customJSPath)) {
      await NativeFile.unlink(customJSPath);
    }
    if (_plugin.customCSS) {
      await downloadFile(_plugin.customCSS, customCSSPath);
    } else if (await NativeFile.exists(customCSSPath)) {
      await NativeFile.unlink(customCSSPath);
    }
    await NativeFile.writeFile(pluginPath, rawCode);
    if (!isStillWanted()) {
      if (await NativeFile.exists(pluginPath)) {
        await NativeFile.unlink(pluginPath);
      }
      return undefined;
    }
    plugins[plugin.id] = plugin;
    currentPlugin = plugin;
  }
  return currentPlugin;
};

const uninstallPlugin = async (_plugin: PluginItem) => {
  plugins[_plugin.id] = undefined;
  store.getAllKeys().forEach(key => {
    if (key.startsWith(_plugin.id)) {
      store.remove(key);
    }
  });
  const pluginFilePath = `${PLUGIN_STORAGE}/${_plugin.id}/index.js`;
  if (await NativeFile.exists(pluginFilePath)) {
    await NativeFile.unlink(pluginFilePath);
  }
};

export const REPOSITORY_CACHE_KEY = 'PLUGIN_REPOSITORY_CACHE';

type RepositoryCache = Record<string, PluginItem[]>;

export interface FetchPluginsResult {
  plugins: PluginItem[];
  /** URLs of enabled repositories that could not be fetched. */
  failedRepositories: string[];
  /** False when a failed repository had no cached listing to fall back on. */
  complete: boolean;
}

const fetchRepository = async (url: string): Promise<PluginItem[]> => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${url} responded with ${res.status}`);
  }
  const data: unknown = await res.json();
  if (!Array.isArray(data)) {
    throw new Error(`${url} did not return a plugin list`);
  }
  return data as PluginItem[];
};

/**
 * Fetches every enabled repository. A repository that can't be reached
 * (offline, GitHub outage) falls back to its last successful listing, so
 * callers decide whether and how to surface the failure.
 */
const fetchPlugins = async (): Promise<FetchPluginsResult> => {
  const allRepositories = await getEnabledRepositoriesFromDb();
  const previousCache =
    getMMKVObject<RepositoryCache>(REPOSITORY_CACHE_KEY) ?? {};
  const nextCache: RepositoryCache = {};
  const allPlugins: PluginItem[] = [];
  const failedRepositories: string[] = [];
  let complete = true;

  const results = await Promise.allSettled(
    allRepositories.map(({ url }) => fetchRepository(url)),
  );

  results.forEach((result, index) => {
    const { url } = allRepositories[index];
    if (result.status === 'fulfilled') {
      nextCache[url] = result.value;
      allPlugins.push(...result.value);
      return;
    }

    failedRepositories.push(url);
    const cached = previousCache[url];
    if (cached) {
      nextCache[url] = cached;
      allPlugins.push(...cached);
    } else {
      complete = false;
    }
  });

  // Only enabled repositories are kept, so disabled ones drop out of the cache.
  setMMKVObject(REPOSITORY_CACHE_KEY, nextCache);

  return {
    plugins: uniqBy(reverse(allPlugins), 'id'),
    failedRepositories,
    complete,
  };
};

const getPlugin = (pluginId: string) => {
  if (pluginId === LOCAL_PLUGIN_ID) {
    return undefined;
  }

  return plugins[pluginId];
};

const loadPlugin = async (pluginId: string) => {
  if (pluginId === LOCAL_PLUGIN_ID) {
    return undefined;
  }
  if (plugins[pluginId]) {
    return plugins[pluginId];
  }

  const filePath = `${PLUGIN_STORAGE}/${pluginId}/index.js`;
  try {
    const code = await NativeFile.readFile(filePath);
    const plugin = initPlugin(pluginId, code);
    plugins[pluginId] = plugin;
    return plugin;
  } catch {
    return undefined;
  }
};

// Returns [] for plugins that don't implement the optional method.
const getFilterSuggestions = async (
  pluginId: string,
  filterKey: string,
  query: string,
): Promise<FilterOption[]> => {
  const plugin = getPlugin(pluginId) ?? (await loadPlugin(pluginId));
  if (typeof plugin?.getFilterSuggestions !== 'function') {
    return [];
  }
  return plugin.getFilterSuggestions(filterKey, query);
};

const initializeInstalledPlugins = async () => {
  const installedPlugins =
    getMMKVObject<PluginItem[]>(INSTALLED_PLUGINS_KEY) || [];
  await Promise.allSettled(
    installedPlugins.map(async plugin => {
      try {
        await migrateLegacyPluginFiles(plugin.id);
      } catch {
        // A failed migration can still be recovered from the repository below.
      }

      const installedPlugin = await loadPlugin(plugin.id);
      if (!installedPlugin) {
        // Startup may stop waiting for this download, so the user can remove
        // the plugin before it finishes. Keep it only if it is still installed.
        await installPlugin(plugin, () =>
          (getMMKVObject<PluginItem[]>(INSTALLED_PLUGINS_KEY) || []).some(
            item => item.id === plugin.id,
          ),
        );
      }
    }),
  );
};

const reloadInstalledPlugins = async (): Promise<string[]> => {
  const installedPlugins =
    getMMKVObject<PluginItem[]>(INSTALLED_PLUGINS_KEY) || [];

  Object.keys(plugins).forEach(pluginId => {
    plugins[pluginId] = undefined;
  });

  const results = await Promise.all(
    installedPlugins.map(async plugin => ({
      plugin,
      source: await loadPlugin(plugin.id),
    })),
  );
  const restoredPlugins = results
    .filter(result => result.source)
    .map(result => result.plugin);

  setMMKVObject(INSTALLED_PLUGINS_KEY, restoredPlugins);

  return results
    .filter(result => !result.source)
    .map(result => result.plugin.id);
};

const LOCAL_PLUGIN_ID = 'local';

export {
  getPlugin,
  loadPlugin,
  initializeInstalledPlugins,
  reloadInstalledPlugins,
  installPlugin,
  uninstallPlugin,
  installPlugin as updatePlugin,
  fetchPlugins,
  getFilterSuggestions,
  LOCAL_PLUGIN_ID,
};
