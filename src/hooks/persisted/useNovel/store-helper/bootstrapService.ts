import { ChapterFilterKey, ChapterOrderKey } from '@database/constants';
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
} from '@database/queries/NovelQueries';
import { ChapterInfo, NovelInfo } from '@database/types';
import {
  fetchNovel as defaultFetchNovel,
  fetchPage as defaultFetchPage,
} from '@services/plugin/fetch';
import { getString as defaultGetString } from '@i18n/translations';
import { driveSyncManager } from '@services/sync/driveSyncManager';
import { BatchInfo, CHAPTER_BATCH_SIZE } from '../types';

export interface ChapterLoadResult {
  chapters: ChapterInfo[];
  batchInformation: BatchInfo;
  firstUnreadChapter: ChapterInfo | undefined;
}

export { CHAPTER_BATCH_SIZE };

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
}: {
  pluginId: string;
  novelPath: string;
  pageIndex: number;
  settingsSort: ChapterOrderKey;
  settingsFilter: ChapterFilterKey[];
  excludedScanlators?: string[];
}) =>
  JSON.stringify([
    pluginId,
    novelPath,
    pageIndex,
    settingsSort,
    settingsFilter,
    excludedScanlators ?? [],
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
  insertChapters: defaultInsertChapters,
  getPageChapters: defaultGetPageChapters,
  getFirstUnreadChapter: defaultGetFirstUnreadChapter,
  getChapterByPathSync: defaultGetChapterByPathSync,
  getLastReadChapterSync: defaultGetLastReadChapterSync,
  getNovelScanlatorsSync: defaultGetNovelScanlatorsSync,
  getString: defaultGetString,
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

  const toTimestampMs = (time?: string | null): number => {
    if (!time) return NaN;
    const normalized =
      time.includes(' ') && !time.includes('T')
        ? `${time.replace(' ', 'T')}Z`
        : time;
    return new Date(normalized).getTime();
  };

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
        const fromHistory = deps.getLastReadChapterSync(novelId);
        if (fromHistory && fromHistory.path !== matched.path) {
          const historyMs = toTimestampMs(fromHistory.readTime);
          const matchedMs = toTimestampMs(matched.readTime);
          if (
            !Number.isNaN(historyMs) &&
            (Number.isNaN(matchedMs) || historyMs > matchedMs)
          ) {
            return {
              lastRead: fromHistory,
              lastReadChanged: true,
            };
          }
        }
        return {
          lastRead: matched,
          lastReadChanged: hasLastReadChanged(currentLastRead, matched),
        };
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

  const resolveNovel = async (
    novelPath: string,
    pluginId: string,
  ): Promise<NovelInfo | undefined> => {
    let tmpNovel = deps.getNovelByPath(novelPath, pluginId);
    if (!tmpNovel) {
      const sourceNovel = await deps
        .fetchNovel(pluginId, novelPath)
        .catch(() => {
          throw new Error(deps.getString('updatesScreen.unableToGetNovel'));
        });
      await deps.insertNovelAndChapters(pluginId, sourceNovel);
      tmpNovel = deps.getNovelByPath(novelPath, pluginId);

      if (!tmpNovel) {
        return;
      }
    }

    return tmpNovel;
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
  }: {
    novel: NovelInfo;
    novelPath: string;
    pluginId: string;
    pages: string[];
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    excludedScanlators?: string[];
  }): Promise<ChapterLoadResult> => {
    const page = pages[pageIndex] ?? pages[0] ?? '1';
    let newChapters: ChapterInfo[] = [];

    let chapterCount = await deps.getChapterCount(
      novel.id,
      page,
      settingsFilter,
      excludedScanlators,
    );
    const isPartialSync = driveSyncManager.isPartialSyncedNovel(
      pluginId,
      novelPath,
    );

    if (isPartialSync || (!chapterCount && settingsFilter.length === 0)) {
      try {
        const sourcePage = await deps.fetchPage(pluginId, novelPath, page);
        const sourceChapters = sourcePage.chapters.map(ch => {
          return {
            ...ch,
            page,
          };
        });
        await deps.insertChapters(novel.id, sourceChapters);
        if (isPartialSync) {
          driveSyncManager.clearPartialSyncedNovel(pluginId, novelPath);
        }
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
      } catch (error) {
        if (!chapterCount && (!isPartialSync || settingsFilter.length === 0)) {
          throw error;
        }
        if (chapterCount) {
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
      }
    } else if (chapterCount) {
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
  }: {
    novel: NovelInfo | undefined;
    novelPath: string;
    pluginId: string;
    pageIndex: number;
    settingsSort: ChapterOrderKey;
    settingsFilter: ChapterFilterKey[];
    excludedScanlators?: string[];
    lastRead?: ChapterInfo;
  }): Promise<BootstrapResult> => {
    const key = getBootstrapKey({
      pluginId,
      novelPath,
      pageIndex,
      settingsSort,
      settingsFilter,
      excludedScanlators,
    });
    const existing = inflightBootstraps.get(key);
    if (existing) {
      return existing;
    }

    const bootstrapPromise = (async () => {
      try {
        const resolvedNovel =
          novel ?? (await resolveNovel(novelPath, pluginId));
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
      if (chapterCount === 0 && settingsFilter.length === 0) {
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
