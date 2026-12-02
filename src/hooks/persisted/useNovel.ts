import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import { MMKVStorage } from '@utils/mmkv/mmkv';
import {
  deleteCachedNovels as deleteCachedNovelsFromDb,
  getCachedNovels,
  removeNovelsFromLibrary as removeNovelsFromLibraryInDb,
} from '@database/queries/NovelQueries';
import type { NovelInfo } from '@database/types';
import { TRACKED_NOVEL_PREFIX } from './useTrackedNovel';
import {
  LAST_READ_PREFIX,
  NOVEL_PAGE_INDEX_PREFIX,
  NOVEL_SETTINGS_PREFIX,
  defaultNovelSettings,
  defaultPageIndex,
  keyContract,
  type NovelPersistenceInput,
  novelPersistence,
} from './useNovel/store-helper/contracts';
import type { BatchInfo, NovelSettings } from './useNovel/types';

export { NOVEL_PAGE_INDEX_PREFIX, NOVEL_SETTINGS_PREFIX, LAST_READ_PREFIX };
export { defaultNovelSettings, defaultPageIndex };
export type { NovelSettings, BatchInfo };

export const useNovel = () => {
  throw new Error(
    'useNovel has been retired. Access novel domain state/actions via useNovelContext().novelStore selectors.',
  );
};

const clearNovelPersistence = ({
  pluginId,
  novelPath,
}: NovelPersistenceInput) => {
  MMKVStorage.remove(keyContract.pageIndex({ pluginId, novelPath }));
  MMKVStorage.remove(keyContract.settings({ pluginId, novelPath }));
  MMKVStorage.remove(keyContract.lastRead({ pluginId, novelPath }));

  MMKVStorage.remove(novelPersistence.keys.pageIndex({ pluginId, novelPath }));
  MMKVStorage.remove(novelPersistence.keys.settings({ pluginId, novelPath }));
  MMKVStorage.remove(novelPersistence.keys.lastRead({ pluginId, novelPath }));
};

/**
 * Clears what the app keeps for novels outside the database: their tracking
 * link, saved settings and their folder of downloaded or imported files.
 */
const deleteNovelFiles = async (
  novels: Pick<NovelInfo, 'id' | 'pluginId' | 'path'>[],
) => {
  for (const novel of novels) {
    MMKVStorage.remove(`${TRACKED_NOVEL_PREFIX}_${novel.id}`);
    clearNovelPersistence({
      pluginId: novel.pluginId,
      novelPath: novel.path,
    });

    const novelDir = `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}`;
    if (await NativeFile.exists(novelDir)) {
      await NativeFile.unlink(novelDir);
    }
  }
};

export const deleteCachedNovels = async () => {
  await deleteNovelFiles(await getCachedNovels());
  await deleteCachedNovelsFromDb();
};

/**
 * Removes novels from the library. Imported novels are deleted along with
 * their files, since nothing could load them again once they leave it.
 */
export const removeNovelsFromLibrary = async (novelIds: number[]) => {
  await deleteNovelFiles(await removeNovelsFromLibraryInDb(novelIds));
};
