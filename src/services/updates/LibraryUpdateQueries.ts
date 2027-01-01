import { fetchNovel, fetchPage } from '../plugin/fetch';
import { ChapterItem, SourceNovel } from '@plugins/types';
import { getPlugin, LOCAL_PLUGIN_ID } from '@plugins/pluginManager';
import { NOVEL_STORAGE } from '@utils/Storages';
import { downloadFile } from '@plugins/helpers/fetch';
import type { BackgroundTaskEnqueuer } from '@services/backgroundTasks/contracts';
import { dbManager } from '@database/db';
import { novelSchema, chapterSchema } from '@database/schema';
import { eq, and, inArray } from 'drizzle-orm';
import NativeFile from '@modules/native-file';
import { insertChapters } from '@database/queries/ChapterQueries';
import { updateNovelTotalPages } from '@database/queries/NovelQueries';
import { updateNovelSchedule } from './novelSchedule';
import { markNovelRefreshed } from './novelRefreshCooldown';
import { suppressSiteCheckForPlugin } from '@plugins/helpers/challengeVerification';

/**
 * Update novel metadata in the database including cover image.
 */
const updateNovelMetadata = async (
  pluginId: string,
  novelId: number,
  novel: SourceNovel,
) => {
  const { name, summary, author, artist, genres, status, totalPages } = novel;
  let cover = novel.cover;
  const novelDir = `${NOVEL_STORAGE}/${pluginId}/${novelId}`;

  if (!(await NativeFile.exists(novelDir))) {
    await NativeFile.mkdir(novelDir);
  }

  if (cover) {
    const novelCoverPath = `${novelDir}/cover.png`;
    const novelCoverUri = `file://${novelCoverPath}`;
    try {
      await downloadFile(
        cover,
        novelCoverPath,
        getPlugin(pluginId)?.imageRequestInit,
      );
      cover = `${novelCoverUri}?${Date.now()}`;
    } catch {
      // If download fails, we fallback to what was there or null
      cover = undefined;
    }
  }

  await dbManager.write(async tx => {
    await tx
      .update(novelSchema)
      .set({
        name,
        cover: cover || null,
        summary: summary || null,
        author: author || 'unknown',
        artist: artist || null,
        genres: genres || null,
        status: status || null,
        totalPages: totalPages || 0,
      })
      .where(eq(novelSchema.id, novelId))
      .run();
  });
};

interface DeferredDownloads {
  paths: string[];
  namesByPath: Map<string, string>;
}

const enqueueChaptersByPaths = async (
  pluginId: string,
  novelName: string,
  novelId: number,
  paths: string[],
  chapterNameByPath: Map<string, string>,
  enqueue: BackgroundTaskEnqueuer,
) => {
  if (!paths.length) {
    return;
  }
  const insertedNewChapters = await dbManager
    .select({
      id: chapterSchema.id,
      path: chapterSchema.path,
      name: chapterSchema.name,
    })
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        inArray(chapterSchema.path, paths),
      ),
    )
    .all();

  if (insertedNewChapters.length) {
    enqueue({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName,
        novelId,
        pluginId,
        chapters: insertedNewChapters.map(insertedChapter => ({
          chapterId: insertedChapter.id,
          chapterName:
            chapterNameByPath.get(insertedChapter.path) || insertedChapter.name,
        })),
      },
    });
  }
};

/**
 * Update or insert chapters for a novel.
 * Distinguishes between new chapters (triggers download) and existing chapters (updates metadata).
 * Returns how many new chapters were inserted.
 */
const updateNovelChapters = async (
  pluginId: string,
  novelName: string,
  novelId: number,
  chapters: ChapterItem[],
  downloadNewChapters?: boolean,
  page?: string,
  enqueue?: BackgroundTaskEnqueuer,
  deferredDownloads?: DeferredDownloads,
): Promise<number> => {
  if (!chapters.length) {
    return 0;
  }

  const incomingPaths = Array.from(
    new Set(chapters.map(chapter => chapter.path)),
  );
  const existingChapters = incomingPaths.length
    ? await dbManager
        .select({ path: chapterSchema.path })
        .from(chapterSchema)
        .where(
          and(
            eq(chapterSchema.novelId, novelId),
            inArray(chapterSchema.path, incomingPaths),
          ),
        )
        .all()
    : [];

  const existingPathSet = new Set(
    existingChapters.map(chapter => chapter.path),
  );
  const newPaths = incomingPaths.filter(path => !existingPathSet.has(path));

  await insertChapters(novelId, chapters, {
    page,
    touchUpdatedTime: true,
  });

  if (newPaths.length && enqueue) {
    const chapterNameByPath = new Map(
      chapters.map((chapter, index) => [
        chapter.path,
        chapter.name || `Chapter ${index + 1}`,
      ]),
    );
    if (downloadNewChapters) {
      await enqueueChaptersByPaths(
        pluginId,
        novelName,
        novelId,
        newPaths,
        chapterNameByPath,
        enqueue,
      );
    } else if (deferredDownloads) {
      for (const path of newPaths) {
        deferredDownloads.paths.push(path);
        const name = chapterNameByPath.get(path);
        if (name) {
          deferredDownloads.namesByPath.set(path, name);
        }
      }
    }
  }

  return newPaths.length;
};

export interface UpdateNovelOptions {
  downloadNewChapters?: boolean;
  refreshNovelMetadata?: boolean;
  enqueue?: BackgroundTaskEnqueuer;
  /** The user refreshed this novel, so its release schedule is always worked out again. */
  manual?: boolean;
  /** Suppresses interactive site checks (e.g. Cloudflare modals) for silent background fetches. */
  skipSiteCheck?: boolean;
}

const getStoredNovelCounts = async (novelId: number) => {
  const result = await dbManager
    .select({
      totalPages: novelSchema.totalPages,
      totalChapters: novelSchema.totalChapters,
    })
    .from(novelSchema)
    .where(eq(novelSchema.id, novelId))
    .get();

  return {
    totalPages: result?.totalPages ?? 0,
    totalChapters: result?.totalChapters ?? 0,
  };
};

/**
 * Main function to update a novel's metadata and chapters.
 */
const updateNovel = async (
  pluginId: string,
  novelPath: string,
  novelId: number,
  options: UpdateNovelOptions,
) => {
  if (pluginId === LOCAL_PLUGIN_ID) {
    return;
  }
  // Read options.manual, options.skipSiteCheck, and options.downloadNewChapters
  // dynamically so a coalesced manual refresh upgrades the in-flight update.
  const { refreshNovelMetadata, enqueue } = options;

  const releaseSiteCheck = options.skipSiteCheck
    ? suppressSiteCheckForPlugin(pluginId)
    : undefined;
  const getFetchOptions = () =>
    options.skipSiteCheck ? { skipSiteCheck: true } : undefined;

  try {
    const novel = await fetchNovel(pluginId, novelPath, getFetchOptions());
    const { totalPages: oldTotalPages, totalChapters: oldTotalChapters } =
      await getStoredNovelCounts(novelId);
    let newChapters = 0;
    const deferredDownloads: DeferredDownloads = {
      paths: [],
      namesByPath: new Map(),
    };

    if (refreshNovelMetadata) {
      await updateNovelMetadata(pluginId, novelId, novel);
    } else if (novel.totalPages && novel.totalPages !== oldTotalPages) {
      await updateNovelTotalPages(novelId, novel.totalPages);
    }
    newChapters += await updateNovelChapters(
      pluginId,
      novel.name,
      novelId,
      novel.chapters || [],
      options.downloadNewChapters,
      undefined,
      enqueue,
      deferredDownloads,
    );

    // For paged novels: re-fetch the last known page and fetch any new pages
    let hasPageFetchError = false;
    if (novel.totalPages && novel.totalPages > 1) {
      const plugin = getPlugin(pluginId);
      if (plugin?.parsePage) {
        // Re-fetch the last known page to check for new chapters
        if (oldTotalPages > 1) {
          try {
            const sourcePage = await fetchPage(
              pluginId,
              novelPath,
              String(oldTotalPages),
              getFetchOptions(),
            );
            newChapters += await updateNovelChapters(
              pluginId,
              novel.name,
              novelId,
              sourcePage.chapters || [],
              options.downloadNewChapters,
              String(oldTotalPages),
              enqueue,
              deferredDownloads,
            );
          } catch {
            hasPageFetchError = true;
          }
        }

        // Fetch any new pages that were added
        for (let page = oldTotalPages + 1; page <= novel.totalPages; page++) {
          try {
            const sourcePage = await fetchPage(
              pluginId,
              novelPath,
              String(page),
              getFetchOptions(),
            );
            newChapters += await updateNovelChapters(
              pluginId,
              novel.name,
              novelId,
              sourcePage.chapters || [],
              options.downloadNewChapters,
              String(page),
              enqueue,
              deferredDownloads,
            );
          } catch {
            hasPageFetchError = true;
          }
        }
      }
    }

    // A novel's first fetch is its back catalogue, not a release.
    // Read options.manual at schedule time and re-check if a manual refresh
    // coalesced while updateNovelSchedule was awaiting with foundRelease: false.
    const foundRelease = oldTotalChapters > 0 && newChapters > 0;
    const manualAtSchedule = Boolean(options.manual);
    await updateNovelSchedule(novelId, {
      foundRelease,
      manual: manualAtSchedule,
    });
    if (!manualAtSchedule && !foundRelease && options.manual) {
      await updateNovelSchedule(novelId, {
        foundRelease: false,
        manual: true,
      });
    }
    if (
      options.downloadNewChapters &&
      deferredDownloads.paths.length &&
      enqueue
    ) {
      await enqueueChaptersByPaths(
        pluginId,
        novel.name,
        novelId,
        deferredDownloads.paths,
        deferredDownloads.namesByPath,
        enqueue,
      );
    }
    if (!hasPageFetchError) {
      markNovelRefreshed(pluginId, novelPath);
    }
  } finally {
    releaseSiteCheck?.();
  }
};

/**
 * Update a specific page of chapters for a novel.
 */
const updateNovelPage = async (
  pluginId: string,
  novelName: string,
  novelPath: string,
  novelId: number,
  page: string,
  options: Pick<UpdateNovelOptions, 'downloadNewChapters' | 'enqueue'>,
) => {
  const { downloadNewChapters } = options;
  const sourcePage = await fetchPage(pluginId, novelPath, page);

  await updateNovelChapters(
    pluginId,
    novelName,
    novelId,
    sourcePage.chapters || [],
    downloadNewChapters,
    page,
    options.enqueue,
  );
};

export { updateNovel, updateNovelPage };
