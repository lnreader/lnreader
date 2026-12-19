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

export const fetchPluginChapter = (plugin: Plugin, path: string) => {
  const key = JSON.stringify([plugin.id, path]);
  const pending = pendingChapters.get(key);
  if (pending) return pending;
  const request = Promise.resolve(plugin.parseChapter(path)).finally(() =>
    pendingChapters.delete(key),
  );
  pendingChapters.set(key, request);
  return request;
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
