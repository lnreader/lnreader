import { getPlugin } from '@plugins/pluginManager';
import { isUrlAbsolute } from '@plugins/helpers/isAbsoluteUrl';
import { withInteractiveSiteCheck } from '@plugins/helpers/challengeVerification';
import { ChapterItem } from '@plugins/types';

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

export interface PluginFetchOptions {
  skipSiteCheck?: boolean;
}

const runPluginFetch = <T>(
  pluginId: string,
  run: () => Promise<T>,
  options?: PluginFetchOptions,
) => (options?.skipSiteCheck ? run() : withInteractiveSiteCheck(pluginId, run));

export const fetchNovel = async (
  pluginId: string,
  novelPath: string,
  options?: PluginFetchOptions,
) => {
  const plugin = getPlugin(pluginId);
  if (!plugin) {
    throw new Error(`Unknown plugin: ${pluginId}`);
  }
  const res = await runPluginFetch(
    pluginId,
    () => plugin.parseNovel(novelPath),
    options,
  );
  if (res?.chapters) {
    res.chapters = formatChapters(res.chapters);
  }
  return res;
};

export const fetchChapter = async (pluginId: string, chapterPath: string) => {
  const plugin = getPlugin(pluginId);
  let chapterText = `Unknown plugin: ${pluginId}`;
  if (plugin) {
    chapterText = await withInteractiveSiteCheck(pluginId, () =>
      plugin.parseChapter(chapterPath),
    );
  }
  return chapterText;
};

export const fetchPage = async (
  pluginId: string,
  novelPath: string,
  page: string,
  options?: PluginFetchOptions,
) => {
  const plugin = getPlugin(pluginId);

  if (!plugin) {
    throw new Error(`Unknown plugin: ${pluginId}`);
  }

  if (!plugin.parsePage) {
    throw new Error(`Could not fetch chapters for page ${page}`);
  }
  const res = await runPluginFetch(
    pluginId,
    () => plugin.parsePage!(novelPath, page),
    options,
  );
  if (res?.chapters) {
    res.chapters = formatChapters(res.chapters);
  }
  return res;
};

/** Such a source lists every chapter with the novel and has no pages to fetch. */
export const isUnpagedSource = (pluginId: string) => {
  const plugin = getPlugin(pluginId);
  return plugin !== undefined && !plugin.parsePage;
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
