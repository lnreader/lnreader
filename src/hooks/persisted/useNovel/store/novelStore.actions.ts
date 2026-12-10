import { ChapterFilterKey, ChapterOrderKey } from '@database/constants';
import { getString } from '@i18n/translations';
import { NovelSettings } from '../types';
import {
  BootstrapFailureResult,
  BootstrapSuccessResult,
} from '../store-helper/bootstrapService';
import {
  GetState,
  NovelStoreDependencies,
  NovelStoreNovelActions,
  SetState,
} from './novelStore.types';

interface CreateNovelStoreActionsParams {
  set: SetState;
  get: GetState;
  deps: NovelStoreDependencies;
  defaultChapterSort: ChapterOrderKey;
}

const resolveBootstrapError = (result: BootstrapFailureResult): string => {
  if (result.reason === 'missing-chapters') {
    return getString('updatesScreen.unableToGetNovel');
  }
  if (result.reason === 'error') {
    // A real fetch/parse failure — don't claim the novel is missing.
    return getString('novelScreen.loadFailed');
  }
  return getString('novelScreen.notFound');
};

export const createNovelStoreActions = ({
  set,
  get,
  deps,
  defaultChapterSort,
}: CreateNovelStoreActionsParams): NovelStoreNovelActions => {
  let inflightBootstrap: Promise<boolean> | null = null;
  let lastReadVersion = 0;

  const getSettingsSort = (settings: NovelSettings): ChapterOrderKey =>
    settings.sort || defaultChapterSort;

  const getSettingsFilter = (settings: NovelSettings): ChapterFilterKey[] =>
    settings.filter ?? [];

  const persistResolvedPageIndex = (pageIndex: number) => {
    if (get().pageIndex !== pageIndex) {
      deps.persistPageIndex?.(pageIndex);
    }
  };

  const persistResolvedLastRead = (result: BootstrapSuccessResult) => {
    if (!result.lastReadChanged) {
      return;
    }
    if (result.lastRead) {
      deps.persistLastRead?.(result.lastRead);
    } else {
      deps.clearLastRead?.();
    }
  };

  return {
    bootstrapNovel: async () => {
      if (inflightBootstrap) {
        return inflightBootstrap;
      }

      const requestId = deps.chapterRequestCoordinator.invalidate();
      inflightBootstrap = (async () => {
        set({ loading: true, fetching: true, error: undefined });

        const state = get();
        const initialLastRead = state.lastRead;
        const startLastReadVersion = lastReadVersion;
        const result = await deps.bootstrapService.bootstrapNovelAsync({
          novel: state.novel,
          novelPath: state.novelPath,
          pluginId: state.pluginId,
          pageIndex: state.pageIndex,
          settingsSort: getSettingsSort(state.novelSettings),
          settingsFilter: getSettingsFilter(state.novelSettings),
          excludedScanlators: state.novelSettings.excludedScanlators,
          lastRead: state.lastRead,
        });

        if (requestId !== deps.chapterRequestCoordinator.current()) {
          return false;
        }

        if (!result.ok) {
          set({
            loading: false,
            fetching: false,
            error: resolveBootstrapError(result),
          });
          return false;
        }

        const canApplyLastRead =
          lastReadVersion === startLastReadVersion &&
          get().lastRead === initialLastRead;

        persistResolvedPageIndex(result.pageIndex);
        if (canApplyLastRead) {
          persistResolvedLastRead(result);
        }
        set({
          loading: false,
          fetching: false,
          novel: result.novel,
          pages: result.pages,
          pageIndex: result.pageIndex,
          chapters: deps.transformChapters(result.chapters),
          batchInformation: result.batchInformation,
          firstUnreadChapter: result.firstUnreadChapter,
          scanlators: result.scanlators,
          ...(canApplyLastRead &&
          (result.lastReadChanged || result.lastRead !== undefined)
            ? { lastRead: result.lastRead }
            : {}),
        });

        return true;
      })().finally(() => {
        inflightBootstrap = null;
      });

      return inflightBootstrap;
    },
    bootstrapNovelSync: () => {
      deps.chapterRequestCoordinator.invalidate();
      const state = get();
      const result = deps.bootstrapService.bootstrapNovelSync({
        novel: state.novel,
        novelPath: state.novelPath,
        pluginId: state.pluginId,
        pageIndex: state.pageIndex,
        settingsSort: getSettingsSort(state.novelSettings),
        settingsFilter: getSettingsFilter(state.novelSettings),
        excludedScanlators: state.novelSettings.excludedScanlators,
        lastRead: state.lastRead,
      });

      if (!result.ok) {
        return false;
      }

      persistResolvedPageIndex(result.pageIndex);
      persistResolvedLastRead(result);
      set({
        loading: false,
        fetching: false,
        novel: result.novel,
        pages: result.pages,
        pageIndex: result.pageIndex,
        chapters: deps.transformChapters(result.chapters),
        batchInformation: result.batchInformation,
        firstUnreadChapter: result.firstUnreadChapter,
        scanlators: result.scanlators,
        ...(result.lastReadChanged || result.lastRead !== undefined
          ? { lastRead: result.lastRead }
          : {}),
      });

      return true;
    },

    getChapters: async () => {
      const state = get();
      if (!state.novel || state.pages.length === 0) {
        return;
      }

      const requestId = deps.chapterRequestCoordinator.invalidate();
      const pageIndex = Math.min(
        Math.max(state.pageIndex, 0),
        state.pages.length - 1,
      );
      persistResolvedPageIndex(pageIndex);
      if (pageIndex !== state.pageIndex) {
        set({ pageIndex });
      }
      set({ loading: false, fetching: true });
      try {
        const result = await deps.bootstrapService.getChaptersForPage({
          novel: state.novel,
          novelPath: state.novelPath,
          pluginId: state.pluginId,
          pages: state.pages,
          pageIndex,
          settingsSort: getSettingsSort(state.novelSettings),
          settingsFilter: getSettingsFilter(state.novelSettings),
          excludedScanlators: state.novelSettings.excludedScanlators,
        });

        if (requestId !== deps.chapterRequestCoordinator.current()) {
          return;
        }

        set({
          chapters: deps.transformChapters(result.chapters),
          batchInformation: result.batchInformation,
          firstUnreadChapter: result.firstUnreadChapter,
        });
      } finally {
        if (requestId === deps.chapterRequestCoordinator.current()) {
          set({ fetching: false });
        }
      }
    },

    refreshNovel: async () => {
      const requestId = deps.chapterRequestCoordinator.invalidate();
      set({ loading: true, fetching: true });
      try {
        const state = get();
        const initialLastRead = state.lastRead;
        const startLastReadVersion = lastReadVersion;
        const refreshed = await deps.bootstrapService.bootstrapNovelAsync({
          novel: undefined,
          novelPath: state.novelPath,
          pluginId: state.pluginId,
          pageIndex: state.pageIndex,
          settingsSort: getSettingsSort(state.novelSettings),
          settingsFilter: getSettingsFilter(state.novelSettings),
          excludedScanlators: state.novelSettings.excludedScanlators,
          lastRead: state.lastRead,
        });

        if (!refreshed.ok) {
          return;
        }

        if (requestId !== deps.chapterRequestCoordinator.current()) {
          return;
        }

        const canApplyLastRead =
          lastReadVersion === startLastReadVersion &&
          get().lastRead === initialLastRead;

        persistResolvedPageIndex(refreshed.pageIndex);
        if (canApplyLastRead) {
          persistResolvedLastRead(refreshed);
        }
        set({
          novel: refreshed.novel,
          pages: refreshed.pages,
          pageIndex: refreshed.pageIndex,
          chapters: deps.transformChapters(refreshed.chapters),
          batchInformation: refreshed.batchInformation,
          firstUnreadChapter: refreshed.firstUnreadChapter,
          scanlators: refreshed.scanlators,
          ...(canApplyLastRead &&
          (refreshed.lastReadChanged || refreshed.lastRead !== undefined)
            ? { lastRead: refreshed.lastRead }
            : {}),
        });
      } finally {
        if (requestId === deps.chapterRequestCoordinator.current()) {
          set({ loading: false, fetching: false });
        }
      }
    },

    setNovel: novelState => set({ novel: novelState }),
    setPages: pagesState => set({ pages: pagesState }),
    setPageIndex: index => {
      set({ pageIndex: index });
      deps.persistPageIndex?.(index);
    },
    openPage: async index => {
      const state = get();
      if (state.pages.length === 0) {
        return;
      }
      const resolvedIndex = Math.min(
        Math.max(index, 0),
        state.pages.length - 1,
      );
      // Callers open the page a chapter belongs to without knowing whether it
      // is already open; re-querying it would rebuild the whole chapter list.
      if (resolvedIndex === state.pageIndex && state.chapters.length > 0) {
        return;
      }
      set({ pageIndex: resolvedIndex });
      deps.persistPageIndex?.(resolvedIndex);
      await get().actions.getChapters();
    },
    setNovelSettings: settings => {
      set({ novelSettings: settings });
      deps.persistNovelSettings?.(settings);

      const state = get();
      if (state.novel && state.pages.length > 0) {
        void state.actions.getChapters();
      }
    },
    setLastRead: chapter => {
      lastReadVersion += 1;
      set({ lastRead: chapter });
      deps.persistLastRead?.(chapter);
    },
    followNovel: async () => {
      const state = get();
      const currentNovel = state.novel;
      if (!currentNovel || !deps.switchNovelToLibrary) {
        return;
      }

      const completed = await deps.switchNovelToLibrary(
        state.novelPath,
        state.pluginId,
      );
      if (!completed) return;
      set(inner => {
        if (!inner.novel) {
          return {};
        }
        const inLibrary = !inner.novel.inLibrary;
        const schedule = inLibrary
          ? deps.readNovelSchedule?.(inner.novel.id)
          : undefined;
        return {
          novel: {
            ...inner.novel,
            ...schedule,
            inLibrary,
          },
        };
      });
    },
  };
};
