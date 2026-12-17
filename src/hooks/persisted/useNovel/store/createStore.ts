import { NovelInfo } from '@database/types';
import { NovelSettings } from '@hooks/persisted/useNovel';
import { novelPersistence } from '@hooks/persisted/useNovel/store-helper/persistence';
import { createNovelSlice } from '@hooks/persisted/useNovel/store/novelStore';
import { ChapterOrderKey } from '@database/constants';
import {
  NovelStoreApi,
  NovelStoreDependencies,
  NovelStoreState,
} from './novelStore.types';
import { createStore as createZustandStore } from 'zustand';
import { createNovelStoreActions } from './novelStore.actions';
import { createInitialChapterSlice } from './novelStore.chapterState';
import { createNovelStoreChapterActions } from './novelStore.chapterActions';
import { createBootstrapService } from '../store-helper/bootstrapService';
import { defaultChapterActionsDependencies } from './chapterActions';
import { getNovelById } from '@database/queries/NovelQueries';

interface Props {
  pluginId: string;
  path: string;
  novel?: NovelInfo;
  defaultChapterSort: ChapterOrderKey;
  showPaginatedChaptersAsOneList?: boolean;
  switchNovelToLibrary: (
    novelPath: string,
    pluginId: string,
  ) => Promise<boolean>;
}

export function createStore({
  novel,
  defaultChapterSort,
  showPaginatedChaptersAsOneList,
  path,
  pluginId,
  switchNovelToLibrary,
}: Props): NovelStoreApi {
  const persistenceInput = {
    pluginId,
    novelPath: path,
  };

  const novelSettings: NovelSettings = {
    sort: defaultChapterSort,
    ...novelPersistence.readSettings(persistenceInput),
  };

  const bootstrapService = createBootstrapService(
    {},
    { showPaginatedChaptersAsOneList },
  );
  let chapterRequestVersion = 0;
  const chapterRequestCoordinator = {
    current: () => chapterRequestVersion,
    invalidate: () => ++chapterRequestVersion,
  };
  let storeRef: { getState: () => NovelStoreState } | null = null;
  const deps: NovelStoreDependencies = {
    bootstrapService,
    chapterActionsDependencies: defaultChapterActionsDependencies,
    chapterRequestCoordinator,
    transformChapters: c => {
      const excluded =
        storeRef?.getState().novelSettings.excludedScanlators || [];
      if (excluded.length === 0) {
        return c;
      }
      return c.filter(ch => !ch.scanlator || !excluded.includes(ch.scanlator));
    },
    persistPageIndex: value =>
      novelPersistence.writePageIndex(persistenceInput, value),
    persistNovelSettings: value => {
      novelPersistence.writeSettings(persistenceInput, value);
    },
    persistLastRead: chapter =>
      novelPersistence.writeLastRead(persistenceInput, chapter),
    clearLastRead: () => novelPersistence.clearLastRead(persistenceInput),
    switchNovelToLibrary,
    readNovelSchedule: novelId => {
      const saved = getNovelById(novelId);
      return (
        saved && {
          fetchInterval: saved.fetchInterval,
          nextUpdate: saved.nextUpdate,
        }
      );
    },
  };

  const store = createZustandStore<NovelStoreState>()((set, get) => {
    const chapterSlice = createInitialChapterSlice();
    const actions = {
      ...createNovelStoreActions({
        set,
        get,
        deps,
        defaultChapterSort: novelSettings.sort,
      }),
      ...createNovelStoreChapterActions({
        set,
        get,
        bootstrapService: deps.bootstrapService,
        chapterActionsDependencies: deps.chapterActionsDependencies,
        chapterRequestCoordinator,
        transformChapters: deps.transformChapters,
        defaultChapterSort: novelSettings.sort,
      }),
    };
    return {
      ...createNovelSlice({
        pluginId,
        novelPath: path,
        novel,
        defaultChapterSort,
        initialPageIndex: novelPersistence.readPageIndex({
          pluginId,
          novelPath: path,
        }),
        initialNovelSettings: novelSettings,
        initialLastRead: novelPersistence.readLastRead(persistenceInput),
      }),
      ...chapterSlice,
      actions,
    };
  });
  storeRef = store;

  return store;
}
