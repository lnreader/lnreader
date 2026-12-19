import { getPlugin } from '@plugins/pluginManager';
import { isUrlAbsolute } from '@plugins/helpers/isAbsoluteUrl';
import { ChapterItem, Plugin } from '@plugins/types';

function formatChapters<T extends ChapterItem[] | undefined>(chapters: T): T {
  if (!chapters) {
    return undefined as T;
  }
  return chapters.map(ch => {
    if (Array.isArray(ch.scanlator)) {
      return {
        ...ch,
        scanlator: ch.scanlator.join(', '),
      };
    }
    return ch;
  }) as T;
}

export const fetchNovel = async (pluginId: string, novelPath: string) => {
  const plugin = getPlugin(pluginId);
  if (!plugin) {
    throw new Error(`Unknown plugin: ${pluginId}`);
  }
  const res = await plugin.parseNovel(novelPath);
  if (res?.chapters) {
    res.chapters = formatChapters(res.chapters);
  }
  return res;
};

// A page turn can race the background download. Share only the source
// request, since the reader and downloader handle HTML and images differently.
const pendingChapters = new Map<string, Promise<string>>();

export const fetchPluginChapter = async (
  plugin: Plugin,
  path: string,
  signal?: AbortSignal,
) => {
  if (signal?.aborted) throw new Error('Chapter request cancelled');
  const key = JSON.stringify([plugin.id, path]);
  const forget = () => {
    if (pendingChapters.get(key) === request) pendingChapters.delete(key);
  };
  const request =
    pendingChapters.get(key) ??
    Promise.resolve(plugin.parseChapter(path)).finally(forget);
  pendingChapters.set(key, request);
  if (!signal) return request;

  // Plugins need not support cancellation. Let an existing reader finish, but
  // never make a restarted worker wait on the interrupted network request.
  return new Promise<string>((resolve, reject) => {
    const cancel = () => {
      forget();
      reject(new Error('Chapter request cancelled'));
    };
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    request
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', cancel));
  });
};

export const fetchChapter = async (pluginId: string, chapterPath: string) => {
  const plugin = getPlugin(pluginId);
  return plugin
    ? fetchPluginChapter(plugin, chapterPath)
    : `Unknown plugin: ${pluginId}`;
};

export const fetchPage = async (
  pluginId: string,
  novelPath: string,
  page: string,
) => {
  const plugin = getPlugin(pluginId);

  if (!plugin) {
    throw new Error(`Unknown plugin: ${pluginId}`);
  }

  if (!plugin.parsePage) {
    throw new Error(`Could not fetch chapters for page ${page}`);
  }
  const res = await plugin.parsePage(novelPath, page);
  if (res?.chapters) {
    res.chapters = formatChapters(res.chapters);
  }
  return res;
};

export const resolveUrl = (
  pluginId: string,
  path: string,
  isNovel?: boolean,
) => {
  if (isUrlAbsolute(path)) {
    return path;
  }
  const plugin = getPlugin(pluginId);
  try {
    if (!plugin) {
      throw new Error(`Unknown plugin: ${pluginId}`);
    }
    if (plugin.resolveUrl) {
      return plugin.resolveUrl(path, isNovel);
    }
  } catch {
    return path;
  }
  return plugin.site + path;
};
