import {
  CHAPTER_BATCH_SIZE,
  ChapterFilterKey,
  ChapterOrderKey,
} from '@database/constants';
import {
  getChapterCount as defaultGetChapterCount,
  getChapterCountSync as defaultGetChapterCountSync,
  getChapterByPathSync as defaultGetChapterByPathSync,
  getCustomPages as defaultGetCustomPages,
  getFirstUnreadChapter as defaultGetFirstUnreadChapter,
  getLastReadChapterSync as defaultGetLastReadChapterSync,
  getNovelChaptersSync as defaultGetNovelChaptersSync,
  getPageChapters as defaultGetPageChapters,
  getPageChaptersBatched as defaultGetPageChaptersBatched,
  insertChapters as defaultInsertChapters,
  getNovelScanlatorsSync as defaultGetNovelScanlatorsSync,
} from '@database/queries/ChapterQueries';
import {
  getNovelById as defaultGetNovelById,
  getNovelByPath as defaultGetNovelByPath,
  insertNovelAndChapters as defaultInsertNovelAndChapters,
  updateNovelTotalPages as defaultUpdateNovelTotalPages,
} from '@database/queries/NovelQueries';
import { ChapterInfo, NovelInfo } from '@database/types';
import {
  fetchNovel as defaultFetchNovel,
  fetchPage as defaultFetchPage,
  isUnpagedSource as defaultIsUnpagedSource,
} from '@services/plugin/fetch';
import { markNovelRefreshed as defaultMarkNovelRefreshed } from '@services/updates/novelRefreshCooldown';
import { ChapterItem } from '@plugins/types';
import { BatchInfo } from '../types';

export interface ChapterLoadResult {
  chapters: ChapterInfo[];
  batchInformation: BatchInfo;
  firstUnreadChapter: ChapterInfo | undefined;
}

export interface BootstrapSuccessResult extends ChapterLoadResult {
  ok: true;
  novel: NovelInfo;
  pages: string[];
  pageIndex: number;
  scanlators: string[];
  lastRead?: ChapterInfo;
  lastReadChanged?: boolean;
}

export interface BootstrapFailureResult {
  ok: false;
  reason: 'missing-novel' | 'missing-chapters' | 'error';
  error?: unknown;
}

export type BootstrapResult = BootstrapSuccessResult | BootstrapFailureResult;

const inflightBootstraps = new Map<string, Promise<BootstrapResult>>();

const getBootstrapKey = ({
  pluginId,
  novelPath,
  pageIndex,
  settingsSort,
  settingsFilter,
  excludedScanlators,
  loadedBatch,
}: {
  pluginId: string;
  novelPath: string;
  pageIndex: number;
  settingsSort: ChapterOrderKey;
  settingsFilter: ChapterFilterKey[];
  excludedScanlators?: string[];
  loadedBatch?: number;
}) =>
  JSON.stringify([
    pluginId,
    novelPath,
    pageIndex,
    settingsSort,
    settingsFilter,
    excludedScanlators ?? [],
    loadedBatch ?? 0,
  ]);

const getLastBatchIndex = (chapterCount: number) =>
  Math.max(0, Math.ceil(chapterCount / CHAPTER_BATCH_SIZE) - 1);

const clampPageIndex = (pageIndex: number, pages: string[]) =>
  Math.min(Math.max(pageIndex, 0), Math.max(pages.length - 1, 0));

const defaultBootstrapServiceDependencies = {
  getCustomPages: defaultGetCustomPages,
  getNovelByPath: defaultGetNovelByPath,
  getNovelById: defaultGetNovelById,
  fetchNovel: defaultFetchNovel,
  insertNovelAndChapters: defaultInsertNovelAndChapters,
  getChapterCount: defaultGetChapterCount,
  getChapterCountSync: defaultGetChapterCountSync,
  getPageChaptersBatched: defaultGetPageChaptersBatched,
  getNovelChaptersSync: defaultGetNovelChaptersSync,
  fetchPage: defaultFetchPage,
  isUnpagedSource: defaultIsUnpagedSource,
  insertChapters: defaultInsertChapters,
  updateNovelTotalPages: defaultUpdateNovelTotalPages,
  getPageChapters: defaultGetPageChapters,
  getFirstUnreadChapter: defaultGetFirstUnreadChapter,
  getChapterByPathSync: defaultGetChapterByPathSync,
  getLastReadChapterSync: defaultGetLastReadChapterSync,
  getNovelScanlatorsSync: defaultGetNovelScanlatorsSync,
  markNovelRefreshed: defaultMarkNovelRefreshed,
} as const;
export type BootstrapServiceDependencies =
  typeof defaultBootstrapServiceDependencies;

export const createBootstrapService = (
  dependencies: Partial<BootstrapServiceDependencies> = {},
) => {
  const deps: BootstrapServiceDependencies = {
    ...defaultBootstrapServiceDependencies,
    ...dependencies,
  };

  const hasStoredChapters = (novelId: number) =>
    deps.getCustomPages(novelId).length > 0;

  const calculatePages = (tmpNovel: NovelInfo): string[] => {
    let tmpPages: string[];
    if ((tmpNovel.totalPages ?? 0) > 0) {
      tmpPages = Array(tmpNovel.totalPages)
        .fill(0)
        .map((_, idx) => String(idx + 1));
    } else {
      tmpPages = deps
        .getCustomPages(tmpNovel.id)
        .map(c => c.page)
        .filter((page): page is string => page !== null);
    }

    return tmpPages.length > 0 ? tmpPages : ['1'];
  };

  const hasLastReadChanged = (
    previous: ChapterInfo,
    next: ChapterInfo,
  ): boolean =>
    previous.id !== next.id ||
    previous.novelId !== next.novelId ||
    previous.name !== next.name ||
    previous.unread !== next.unread ||
    previous.readTime !== next.readTime ||
    previous.progress !== next.progress ||
    previous.position !== next.position ||
    previous.page !== next.page;

  const resolveLastRead = (
    novelId: number,
    currentLastRead: ChapterInfo | undefined,
  ): { lastRead: ChapterInfo | undefined; lastReadChanged: boolean } => {
    if (currentLastRead) {
      const hasValidPath =
        typeof currentLastRead.path === 'string' &&
        currentLastRead.path.length > 0;
      const matched = hasValidPath
        ? deps.getChapterByPathSync(novelId, currentLastRead.path)
        : undefined;
      if (matched) {
        return {
          lastRead: matched,
          lastReadChanged: hasLastReadChanged(currentLastRead, matched),
        };
      }
      // The source can return an empty list by mistake, so having no chapters
      // is no reason to forget the reader's place.
      if (!hasStoredChapters(novelId)) {
        return { lastRead: currentLastRead, lastReadChanged: false };
      }
      const fallback = deps.getLastReadChapterSync(novelId);
      return {
        lastRead: fallback,
        lastReadChanged: true,
      };
    }

    const fromHistory = deps.getLastReadChapterSync(novelId);
    if (fromHistory) {
      return {
        lastRead: fromHistory,
        lastReadChanged: true,
      };
    }
    return {
      lastRead: undefined,
      lastReadChanged: false,
    };
  };

  // Chapters fetched again start unread, while the last read one still has its
  // reading state saved outside the database. Stored chapters keep their own.
  const insertMissingChapters = (
    novelId: number,
    chapters: ChapterItem[],
    lastRead: ChapterInfo | undefined,
  ) =>
    deps.insertChapters(novelId, chapters, {
      lastRead:
        lastRead?.path && !hasStoredChapters(novelId) ? lastRead : undefined,
    });

  const resolveNovel = async (
    storedNovel: NovelInfo | undefined,
    novelPath: string,
    pluginId: string,
    lastRead: ChapterInfo | undefined,
  ): Promise<NovelInfo | undefined> => {
    if (storedNovel && hasStoredChapters(storedNovel.id)) {
      return storedNovel;
    }

    const sourceNovel = await deps.fetchNovel(pluginId, novelPath);
    if (storedNovel) {
      // A novel and its chapters are saved in separate transactions, so a
      // failed save can leave the novel alone. Add only the chapters: the
      // stored details may hold the reader's own edits. The page count goes
      // first, because a novel that has chapters is not fetched again.
      if (sourceNovel.totalPages) {
        await deps.updateNovelTotalPages(
          storedNovel.id,
          sourceNovel.totalPages,
        );
      }
      await insertMissingChapters(
        storedNovel.id,
        sourceNovel.chapters,
        lastRead,
      );
    } else {
      await deps.insertNovelAndChapters(pluginId, sourceNovel);
    }
    deps.markNovelRefreshed(pluginId, novelPath);
    return deps.getNovelByPath(novelPath, pluginId);
  };

  const getChaptersForPage = async ({
    novel,
    novelPath,
    pluginId,
    pages,
    pageIndex,
    settingsSort,
    settingsFilter,
    excludedScanlators,
    lastRead,
    loadedBatch,
  }: {
    novel: NovelInfo;
    novelPath: string;
    pluginId: string;
    pages: string[];
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    excludedScanlators?: string[];
    lastRead?: ChapterInfo;
    loadedBatch?: number;
  }): Promise<ChapterLoadResult> => {
    const page = pages[pageIndex] ?? pages[0] ?? '1';
    let newChapters: ChapterInfo[] = [];

    let chapterCount = await deps.getChapterCount(
      novel.id,
      page,
      settingsFilter,
      excludedScanlators,
    );
    let resolvedBatch = 0;
    if (chapterCount) {
      const lastBatch = getLastBatchIndex(chapterCount);
      resolvedBatch = loadedBatch
        ? Math.min(Math.max(loadedBatch, 0), lastBatch)
        : 0;
      if (resolvedBatch > 0) {
        newChapters = await deps.getPageChapters(
          novel.id,
          settingsSort,
          settingsFilter,
          page,
          undefined,
          (resolvedBatch + 1) * CHAPTER_BATCH_SIZE,
          excludedScanlators,
        );
      } else {
        newChapters =
          (await deps.getPageChaptersBatched(
            novel.id,
            settingsSort,
            settingsFilter,
            page,
            0,
            excludedScanlators,
          )) || [];
      }
    } else if (
      (settingsFilter.length === 0 || !hasStoredChapters(novel.id)) &&
      !deps.isUnpagedSource(pluginId)
    ) {
      const sourcePage = await deps.fetchPage(pluginId, novelPath, page);
      const sourceChapters = sourcePage.chapters.map(ch => {
        return {
          ...ch,
          page,
        };
      });
      await insertMissingChapters(novel.id, sourceChapters, lastRead);
      newChapters = await deps.getPageChapters(
        novel.id,
        settingsSort,
        settingsFilter,
        page,
        undefined,
        undefined,
        excludedScanlators,
      );
      chapterCount = await deps.getChapterCount(
        novel.id,
        page,
        settingsFilter,
        excludedScanlators,
      );
    }

    const batchInformation: BatchInfo = {
      batch: resolvedBatch,
      total: getLastBatchIndex(chapterCount),
      totalChapters: chapterCount,
    };
    const unread = deps.getFirstUnreadChapter(
      novel.id,
      settingsFilter,
      page,
      excludedScanlators,
    );
    return {
      chapters: newChapters,
      batchInformation,
      firstUnreadChapter: unread ?? undefined,
    };
  };

  const getNextChapterBatch = async ({
    novel,
    pages,
    pageIndex,
    settingsSort,
    settingsFilter,
    batchInformation,
    excludedScanlators,
  }: {
    novel: NovelInfo | undefined;
    pages: string[];
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    batchInformation: BatchInfo;
    excludedScanlators?: string[];
  }) => {
    const page = pages[pageIndex];
    const nextBatch = batchInformation.batch + 1;
    if (!novel || !page || nextBatch > batchInformation.total) {
      return;
    }

    const newChapters =
      (await deps.getPageChaptersBatched(
        novel.id,
        settingsSort,
        settingsFilter,
        page,
        nextBatch,
        excludedScanlators,
      )) || [];

    return {
      batch: nextBatch,
      chapters: newChapters,
    };
  };

  const loadUpToBatch = async ({
    targetBatch,
    novel,
    pages,
    pageIndex,
    settingsSort,
    settingsFilter,
    batchInformation,
    onBatchLoaded,
    excludedScanlators,
  }: {
    targetBatch: number;
    novel: NovelInfo | undefined;
    pages: string[];
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    batchInformation: BatchInfo;
    onBatchLoaded: (batch: number, chapters: ChapterInfo[]) => void;
    excludedScanlators?: string[];
  }) => {
    const page = pages[pageIndex] ?? '1';
    if (!novel || !page || targetBatch <= batchInformation.batch) {
      return;
    }

    for (
      let batch = batchInformation.batch + 1;
      batch <= targetBatch;
      batch++
    ) {
      if (batch > batchInformation.total) break;

      const newChapters =
        (await deps.getPageChaptersBatched(
          novel.id,
          settingsSort,
          settingsFilter,
          page,
          batch,
          excludedScanlators,
        )) || [];

      onBatchLoaded(batch, newChapters);
    }
  };

  /**
   * Re-reads every chapter the list has loaded (`loadedBatch` batches), with a
   * fresh count: writes can change which chapters a filter keeps.
   */
  const reloadLoadedChapters = async ({
    novel,
    pages,
    pageIndex,
    settingsSort,
    settingsFilter,
    loadedBatch,
    excludedScanlators,
  }: {
    novel: NovelInfo;
    pages: string[];
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    loadedBatch: number;
    excludedScanlators?: string[];
  }): Promise<Pick<ChapterLoadResult, 'chapters' | 'batchInformation'>> => {
    const page = pages[pageIndex] ?? '1';
    const chapterCount = await deps.getChapterCount(
      novel.id,
      page,
      settingsFilter,
      excludedScanlators,
    );
    const total = getLastBatchIndex(chapterCount);
    const batch = Math.min(Math.max(loadedBatch, 0), total);
    const chapters = await deps.getPageChapters(
      novel.id,
      settingsSort,
      settingsFilter,
      page,
      undefined,
      (batch + 1) * CHAPTER_BATCH_SIZE,
      excludedScanlators,
    );
    return {
      chapters,
      batchInformation: { batch, total, totalChapters: chapterCount },
    };
  };

  const bootstrapNovelAsync = async ({
    novel,
    novelPath,
    pluginId,
    pageIndex,
    settingsSort,
    settingsFilter,
    excludedScanlators,
    lastRead,
    loadedBatch,
  }: {
    novel: NovelInfo | undefined;
    novelPath: string;
    pluginId: string;
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    excludedScanlators?: string[];
    lastRead?: ChapterInfo;
    loadedBatch?: number;
  }): Promise<BootstrapResult> => {
    const key = getBootstrapKey({
      pluginId,
      novelPath,
      pageIndex,
      settingsSort,
      settingsFilter,
      excludedScanlators,
      loadedBatch,
    });
    const existing = inflightBootstraps.get(key);
    if (existing) {
      return existing;
    }

    const bootstrapPromise = (async () => {
      try {
        const storedNovel =
          novel && hasStoredChapters(novel.id)
            ? novel
            : deps.getNovelByPath(novelPath, pluginId);
        const resolvedNovel = await resolveNovel(
          storedNovel,
          novelPath,
          pluginId,
          lastRead,
        );
        if (!resolvedNovel) {
          return {
            ok: false,
            reason: 'missing-novel',
          } satisfies BootstrapFailureResult;
        }

        const pages = calculatePages(resolvedNovel);
        const resolvedPageIndex = clampPageIndex(pageIndex, pages);
        const chapterState = await getChaptersForPage({
          novel: resolvedNovel,
          novelPath,
          pluginId,
          pages,
          pageIndex: resolvedPageIndex,
          settingsSort,
          settingsFilter,
          excludedScanlators,
          lastRead: storedNovel && lastRead,
          loadedBatch,
        });

        const scanlators = deps.getNovelScanlatorsSync(resolvedNovel.id);
        const reconciledLastRead = resolveLastRead(resolvedNovel.id, lastRead);

        return {
          ok: true,
          novel: resolvedNovel,
          pages,
          pageIndex: resolvedPageIndex,
          scanlators,
          ...reconciledLastRead,
          ...chapterState,
        } satisfies BootstrapSuccessResult;
      } catch (error) {
        return {
          ok: false,
          reason: 'error',
          error,
        } satisfies BootstrapFailureResult;
      } finally {
        inflightBootstraps.delete(key);
      }
    })();

    inflightBootstraps.set(key, bootstrapPromise);
    return bootstrapPromise;
  };
  const bootstrapNovelSync = ({
    novel: _novel,
    novelPath,
    pluginId,
    pageIndex,
    settingsSort,
    settingsFilter,
    excludedScanlators,
    lastRead,
  }: {
    novel: NovelInfo | undefined;
    novelPath: string;
    pluginId: string;
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    excludedScanlators?: string[];
    lastRead?: ChapterInfo;
  }): BootstrapResult => {
    try {
      const novel = !_novel?.id
        ? deps.getNovelByPath(novelPath, pluginId)
        : deps.getNovelById(_novel.id);
      if (!novel) {
        return {
          ok: false,
          reason: 'missing-novel',
        } satisfies BootstrapFailureResult;
      }

      const pages = calculatePages(novel);
      const resolvedPageIndex = clampPageIndex(pageIndex, pages);
      const page = pages[resolvedPageIndex] ?? '1';
      const chapterCount =
        settingsFilter.length === 0 &&
        pages.length === 1 &&
        (!excludedScanlators || excludedScanlators.length === 0)
          ? (novel.totalChapters ?? 0)
          : deps.getChapterCountSync(
              novel.id,
              page,
              settingsFilter,
              excludedScanlators,
            );
      if (
        chapterCount === 0 &&
        (settingsFilter.length === 0 || !hasStoredChapters(novel.id))
      ) {
        return {
          ok: false,
          reason: 'missing-chapters',
        } satisfies BootstrapFailureResult;
      }

      const newChapters = deps.getNovelChaptersSync(
        novel.id,
        settingsSort,
        settingsFilter,
        page,
        CHAPTER_BATCH_SIZE,
        excludedScanlators,
      );

      const batchInformation: BatchInfo = {
        batch: 0,
        total: getLastBatchIndex(chapterCount),
        totalChapters: chapterCount,
      };
      const unread = deps.getFirstUnreadChapter(
        novel.id,
        settingsFilter,
        page,
        excludedScanlators,
      );
      const scanlators = deps.getNovelScanlatorsSync(novel.id);
      const reconciledLastRead = resolveLastRead(novel.id, lastRead);

      return {
        ok: true,
        novel,
        pages,
        pageIndex: resolvedPageIndex,
        chapters: newChapters,
        batchInformation,
        firstUnreadChapter: unread ?? undefined,
        scanlators,
        ...reconciledLastRead,
      } satisfies BootstrapSuccessResult;
    } catch (error) {
      return {
        ok: false,
        reason: 'error',
        error,
      } satisfies BootstrapFailureResult;
    }
  };

  return {
    getChaptersForPage,
    getNextChapterBatch,
    loadUpToBatch,
    reloadLoadedChapters,
    bootstrapNovelAsync,
    bootstrapNovelSync,
  };
};

export const bootstrapService = createBootstrapService();
