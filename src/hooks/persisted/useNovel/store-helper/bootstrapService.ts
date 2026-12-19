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
} from '@database/queries/NovelQueries';
import { ChapterInfo, NovelInfo } from '@database/types';
import {
  fetchNovel as defaultFetchNovel,
  fetchPage as defaultFetchPage,
} from '@services/plugin/fetch';
import { getString as defaultGetString } from '@i18n/translations';
import { markNovelRefreshed as defaultMarkNovelRefreshed } from '@services/updates/novelRefreshCooldown';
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
  insertChapters: defaultInsertChapters,
  getPageChapters: defaultGetPageChapters,
  getFirstUnreadChapter: defaultGetFirstUnreadChapter,
  getChapterByPathSync: defaultGetChapterByPathSync,
  getLastReadChapterSync: defaultGetLastReadChapterSync,
  getNovelScanlatorsSync: defaultGetNovelScanlatorsSync,
  getString: defaultGetString,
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
      deps.markNovelRefreshed(pluginId, novelPath);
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
    } else if (settingsFilter.length === 0) {
      const sourcePage = await deps.fetchPage(pluginId, novelPath, page);
      const sourceChapters = sourcePage.chapters.map(ch => {
        return {
          ...ch,
          page,
        };
      });
      await deps.insertChapters(novel.id, sourceChapters);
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
