import { ChapterFilterKey, ChapterOrderKey } from '@database/constants';
import { ChapterInfo } from '@database/types';
import { runWhenIdle } from '@utils/runWhenIdle';
import { createBootstrapService } from '../store-helper/bootstrapService';
import {
  bookmarkChaptersAction,
  ChapterActionsDependencies,
  deleteChapterAction,
  deleteChaptersAction,
  increaseTimeSpentAction,
  markChapterReadAction,
  markChaptersReadAction,
  markChaptersUnreadAction,
  markChaptersUnreadAndResetProgressAction,
  markPreviouschaptersReadAction,
  markPreviousChaptersUnreadAction,
  syncDownloadedChaptersAction,
  updateChapterProgressAction,
} from './chapterActions';
import { NovelSettings } from '../types';
import {
  ChapterTextCacheApi,
  ChapterRequestCoordinator,
  GetState,
  NovelStoreChapterActions,
  SetState,
} from './novelStore.types';

interface CreateNovelStoreChapterActionsParams {
  set: SetState;
  get: GetState;
  bootstrapService: Pick<
    ReturnType<typeof createBootstrapService>,
    'getNextChapterBatch' | 'loadUpToBatch' | 'reloadLoadedChapters'
  >;
  chapterActionsDependencies: ChapterActionsDependencies;
  chapterRequestCoordinator: ChapterRequestCoordinator;
  transformChapters: (chs: ChapterInfo[]) => ChapterInfo[];
  defaultChapterSort: ChapterOrderKey;
}

export const createNovelStoreChapterActions = ({
  set,
  get,
  bootstrapService,
  chapterActionsDependencies: baseChapterActionsDependencies,
  chapterRequestCoordinator,
  transformChapters,
  defaultChapterSort,
}: CreateNovelStoreChapterActionsParams): NovelStoreChapterActions => {
  let inflightNextChapterBatch:
    | { version: number; promise: Promise<void> }
    | undefined;
  let inflightLoadUpToBatch:
    | {
        version: number;
        pendingTargetBatch: number | null;
        promise: Promise<void>;
      }
    | undefined;

  const mutateChapters = (mutation: (chs: ChapterInfo[]) => ChapterInfo[]) => {
    if (get().novel) {
      set(state => ({ chapters: mutation(state.chapters) }));
    }
  };

  const setChapters = (chs: ChapterInfo[]) => {
    set({ chapters: transformChapters(chs) });
  };

  const getSettingsSort = (settings: NovelSettings): ChapterOrderKey =>
    settings.sort || defaultChapterSort;

  const getSettingsFilter = (settings: NovelSettings): ChapterFilterKey[] =>
    settings.filter ?? [];

  let inflightReload: Promise<void> | undefined;
  let reloadQueued = false;

  /**
   * Replaces the loaded chapters with what the database now holds for the
   * same range. Calls during a reload coalesce into one more pass after it.
   */
  const reloadLoadedChapters = (): Promise<void> => {
    if (inflightReload) {
      reloadQueued = true;
      return inflightReload;
    }
    inflightReload = (async () => {
      do {
        reloadQueued = false;
        const state = get();
        if (!state.novel || state.pages.length === 0) {
          return;
        }
        // Batch reads already in flight may predate the write: drop them.
        const requestId = chapterRequestCoordinator.invalidate();
        set({ fetching: true });
        try {
          const result = await bootstrapService.reloadLoadedChapters({
            novel: state.novel,
            pages: state.pages,
            pageIndex: state.pageIndex,
            settingsSort: getSettingsSort(state.novelSettings),
            settingsFilter: getSettingsFilter(state.novelSettings),
            loadedBatch: state.batchInformation.batch,
            excludedScanlators: state.novelSettings.excludedScanlators,
          });
          if (requestId === chapterRequestCoordinator.current()) {
            set({
              chapters: transformChapters(result.chapters),
              batchInformation: result.batchInformation,
            });
          }
        } finally {
          if (requestId === chapterRequestCoordinator.current()) {
            set({ fetching: false });
          }
        }
      } while (reloadQueued);
    })().finally(() => {
      inflightReload = undefined;
    });
    return inflightReload;
  };

  // Bulk writes patch only the loaded chapters right away. Once a write
  // settles, the loaded range is re-read, so chapters beyond it and filtered
  // batch offsets match the database again.
  const reloadAfter =
    <Args extends unknown[]>(write: (...args: Args) => Promise<void>) =>
    (...args: Args) => {
      const promise = write(...args);
      const reload = () => {
        reloadLoadedChapters().catch((error: unknown) =>
          baseChapterActionsDependencies.showToast(
            error instanceof Error ? error.message : String(error),
          ),
        );
      };
      promise.then(reload, reload);
      return promise;
    };
  // Inherits rather than copies, so the other dependencies stay live.
  const chapterActionsDependencies: ChapterActionsDependencies = Object.assign(
    Object.create(baseChapterActionsDependencies),
    {
      bookmarkChapters: reloadAfter(
        baseChapterActionsDependencies.bookmarkChapters,
      ),
      markChaptersRead: reloadAfter(
        baseChapterActionsDependencies.markChaptersRead,
      ),
      markChaptersUnread: reloadAfter(
        baseChapterActionsDependencies.markChaptersUnread,
      ),
      markPreviuschaptersRead: reloadAfter(
        baseChapterActionsDependencies.markPreviuschaptersRead,
      ),
      markPreviousChaptersUnread: reloadAfter(
        baseChapterActionsDependencies.markPreviousChaptersUnread,
      ),
      updateChapterProgressByIds: reloadAfter(
        baseChapterActionsDependencies.updateChapterProgressByIds,
      ),
      deleteChapters: reloadAfter(
        baseChapterActionsDependencies.deleteChapters,
      ),
    },
  );

  const createChapterTextCache = (): ChapterTextCacheApi => {
    return {
      read: chapterId => get().chapterTextCache[chapterId],
      write: (chapterId, value) => {
        set({
          chapterTextCache: {
            ...get().chapterTextCache,
            [chapterId]: value,
          },
        });
      },
      remove: chapterId => {
        const { [chapterId]: _ignored, ...rest } = get().chapterTextCache;
        set({
          chapterTextCache: rest,
        });
      },
      clear: () => {
        set({
          chapterTextCache: {},
        });
      },
    };
  };

  const appendBatch = (
    version: number,
    batch: number,
    chapters: ChapterInfo[],
  ) => {
    if (version !== chapterRequestCoordinator.current()) {
      return;
    }

    set(curr => {
      if (batch <= curr.batchInformation.batch) {
        return {};
      }

      const existingIds = new Set(curr.chapters.map(chapter => chapter.id));
      const newChapters = chapters.filter(
        chapter => !existingIds.has(chapter.id),
      );
      return {
        batchInformation: {
          ...curr.batchInformation,
          batch,
        },
        chapters: curr.chapters.concat(newChapters),
      };
    });
  };

  const queueLoadUpToBatch = (targetBatch: number): Promise<void> => {
    const version = chapterRequestCoordinator.current();
    if (inflightLoadUpToBatch?.version === version) {
      inflightLoadUpToBatch.pendingTargetBatch = Math.max(
        inflightLoadUpToBatch.pendingTargetBatch ?? targetBatch,
        targetBatch,
      );
      return inflightLoadUpToBatch.promise;
    }

    const request = {
      version,
      pendingTargetBatch: targetBatch as number | null,
      promise: Promise.resolve(),
    };
    request.promise = (async () => {
      while (
        request.pendingTargetBatch !== null &&
        request.version === chapterRequestCoordinator.current()
      ) {
        const nextTarget = request.pendingTargetBatch;
        request.pendingTargetBatch = null;
        const state = get();

        if (nextTarget <= state.batchInformation.batch) {
          continue;
        }

        // Same deferral as getNextChapterBatch: the batched reads are
        // synchronous 1000-row materialisations that must not run mid-scroll.
        await new Promise<void>(resolve => {
          runWhenIdle(() => resolve(), 1000);
        });
        await bootstrapService.loadUpToBatch({
          targetBatch: nextTarget,
          novel: state.novel,
          pages: state.pages,
          pageIndex: state.pageIndex,
          settingsSort: getSettingsSort(state.novelSettings),
          settingsFilter: getSettingsFilter(state.novelSettings),
          batchInformation: state.batchInformation,
          onBatchLoaded: (batch, chapters) => {
            appendBatch(request.version, batch, transformChapters(chapters));
          },
          excludedScanlators: state.novelSettings.excludedScanlators,
        });
      }
    })().finally(() => {
      if (inflightLoadUpToBatch === request) {
        inflightLoadUpToBatch = undefined;
      }
    });

    inflightLoadUpToBatch = request;
    return request.promise;
  };

  return {
    chapterTextCache: createChapterTextCache(),
    getNextChapterBatch: async () => {
      const version = chapterRequestCoordinator.current();
      if (inflightNextChapterBatch?.version === version) {
        return inflightNextChapterBatch.promise;
      }

      const state = get();
      const request = {
        version,
        promise: Promise.resolve(),
      };
      request.promise = (async () => {
        // The batched read materialises up to 1000 chapter rows on the JS
        // thread synchronously; running it inside the scroll callback stalls
        // the list at every batch boundary on novels with >1000 chapters
        // (measured frame drops). Defer it until the thread is idle.
        await new Promise<void>(resolve => {
          runWhenIdle(() => resolve(), 1000);
        });
        const result = await bootstrapService.getNextChapterBatch({
          novel: state.novel,
          pages: state.pages,
          pageIndex: state.pageIndex,
          settingsSort: getSettingsSort(state.novelSettings),
          settingsFilter: getSettingsFilter(state.novelSettings),
          batchInformation: state.batchInformation,
          excludedScanlators: state.novelSettings.excludedScanlators,
        });

        if (
          !result ||
          request.version !== chapterRequestCoordinator.current()
        ) {
          return;
        }

        appendBatch(
          request.version,
          result.batch,
          transformChapters(result.chapters),
        );
      })().finally(() => {
        if (inflightNextChapterBatch === request) {
          inflightNextChapterBatch = undefined;
        }
      });

      inflightNextChapterBatch = request;
      return request.promise;
    },

    loadUpToBatch: async (targetBatch: number) => {
      await queueLoadUpToBatch(targetBatch);
    },

    updateChapter: (index, update) => {
      if (get().novel) {
        set(state => {
          const next = [...state.chapters];
          next[index] = { ...next[index], ...update };
          return {
            chapters: next,
          };
        });
      }
    },

    setChapters,

    extendChapters: chs => {
      set(state => ({
        chapters: state.chapters.concat(transformChapters(chs)),
      }));
    },

    bookmarkChapters: chaptersState => {
      bookmarkChaptersAction(
        chaptersState,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markPreviouschaptersRead: chapterId => {
      markPreviouschaptersReadAction(
        chapterId,
        get().novel,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markChapterRead: chapterId => {
      markChapterReadAction(
        chapterId,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markChaptersRead: chaptersState => {
      markChaptersReadAction(
        chaptersState,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markPreviousChaptersUnread: chapterId => {
      markPreviousChaptersUnreadAction(
        chapterId,
        get().novel,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markChaptersUnread: chaptersState => {
      markChaptersUnreadAction(
        chaptersState,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    markChaptersUnreadAndResetProgress: chaptersState =>
      markChaptersUnreadAndResetProgressAction(
        chaptersState,
        mutateChapters,
        chapterActionsDependencies,
      ),

    updateChapterProgress: (chapterId, progress) => {
      updateChapterProgressAction(
        chapterId,
        progress,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    deleteChapter: chapter => {
      deleteChapterAction(
        chapter,
        get().novel,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    deleteChapters: chaptersState => {
      deleteChaptersAction(
        chaptersState,
        get().novel,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    refreshChapters: () => {
      void get().actions.getChapters();
    },

    syncDownloadedChapters: () => {
      // With a download filter, downloads change which chapters are in the
      // list (and the batch offsets), so only a reload is correct.
      const filter = getSettingsFilter(get().novelSettings);
      if (filter.includes('downloaded') || filter.includes('not-downloaded')) {
        return reloadLoadedChapters();
      }
      return syncDownloadedChaptersAction(
        () => get().novel,
        mutateChapters,
        chapterActionsDependencies,
      );
    },

    increaseTimeSpent: (chapterId, timeSpent) => {
      increaseTimeSpentAction(chapterId, timeSpent, chapterActionsDependencies);
    },
  };
};
