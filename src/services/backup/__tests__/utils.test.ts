import {
  _restoreNovelsAndChapters,
  getAllNovels,
  notifyNovelsRestored,
} from '@database/queries/NovelQueries';
import {
  getAllNovelChapters,
  getChapterByPath,
  getLastReadChapter,
} from '@database/queries/ChapterQueries';
import {
  _restoreCategory,
  getAllNovelCategories,
  getCategoriesFromDb,
} from '@database/queries/CategoryQueries';
import {
  _restoreRepository,
  getRepositoriesFromDb,
} from '@database/queries/RepositoryQueries';
import NativeFile from '@modules/native-file';
import { MMKVStorage, setMMKVValuesQuietly } from '@utils/mmkv/mmkv';
import NativeZipArchive from '@modules/native-zip-archive';
import {
  assertSupportedBackupArchive,
  clearRestoreWorkingFiles,
  clearRestoreWorkingFilesAfterRestore,
  isPickedBackupPath,
  prepareBackupData,
  restoreData,
} from '../utils';
import { createArchiveBackupSource } from '../backupSource';
import type { BackupOptions } from '../options';

// Null, as where there is no native restore, unless a test provides one.
const mockNativeRestore: { current: null | Record<string, jest.Mock> } = {
  current: null,
};
jest.mock('@modules/native-backup-restore', () => ({
  __esModule: true,
  get default() {
    return mockNativeRestore.current;
  },
}));

jest.mock('@database/db', () => ({
  db: { getDbPath: () => '/data/lnreader.db' },
  dbManager: { runExclusive: jest.fn((run: () => unknown) => run()) },
}));

jest.mock('@database/queries/NovelQueries', () => ({
  _restoreNovelsAndChapters: jest.fn(),
  getAllNovels: jest.fn(),
  getNativeRestorePlan: jest.fn(() => ({ novelColumns: [] })),
  notifyNovelsRestored: jest.fn(async () => undefined),
}));

jest.mock('@database/queries/ChapterQueries', () => ({
  getAllNovelChapters: jest.fn(),
  getChapterByPath: jest.fn(),
  getLastReadChapter: jest.fn(),
}));

jest.mock('@database/queries/CategoryQueries', () => ({
  _restoreCategory: jest.fn(),
  getAllNovelCategories: jest.fn(),
  getCategoriesFromDb: jest.fn(),
}));

jest.mock('@database/queries/RepositoryQueries', () => ({
  _restoreRepository: jest.fn(),
  getRepositoriesFromDb: jest.fn(),
}));

jest.mock('@hooks/persisted/useSelfHost', () => ({
  SELF_HOST_BACKUP: 'SELF_HOST_BACKUP',
}));

jest.mock('@hooks/persisted/useWebDavBackup', () => ({
  WEBDAV_BACKUP_CONFIG: 'WEBDAV_BACKUP_CONFIG',
}));

jest.mock('@hooks/persisted/useS3Backup', () => ({
  S3_BACKUP_CONFIG: 'S3_BACKUP_CONFIG',
}));

jest.mock('@hooks/persisted/migrations/trackerMigration', () => ({
  OLD_TRACKED_NOVEL_PREFIX: 'OLD_TRACKED_NOVEL_PREFIX',
  TRACKED_NOVEL_MIGRATION: 'TRACKED_NOVEL_MIGRATION_V1',
}));

jest.mock('@hooks/persisted/useUpdates', () => ({
  LAST_UPDATE_TIME: 'LAST_UPDATE_TIME',
}));

jest.mock('@utils/mmkv/mmkv', () => ({
  setMMKVValuesQuietly: jest.fn(),
  MMKVStorage: {
    getAllKeys: jest.fn(() => []),
    getBoolean: jest.fn(),
    getString: jest.fn(),
    set: jest.fn(),
    remove: jest.fn(),
  },
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string, params?: object) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));

jest.mock('@plugins/pluginManager', () => ({
  INSTALLED_PLUGINS_KEY: 'INSTALL_PLUGINS',
}));

jest.mock('@utils/Storages', () => ({
  NOVEL_STORAGE: '/storage/Novels',
  ROOT_STORAGE: '/storage',
}));

const pluginOnlyOptions: BackupOptions = {
  library: false,
  settings: false,
  plugins: true,
  downloadedFiles: false,
};

describe('selective backup data', () => {
  beforeEach(() => {
    jest.mocked(NativeFile.exists).mockResolvedValue(false);
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest.mocked(NativeFile.writeFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.copyFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.moveFile).mockResolvedValue(undefined);
    jest.mocked(getAllNovels).mockResolvedValue([]);
    jest.mocked(getAllNovelChapters).mockResolvedValue([]);
    jest.mocked(getCategoriesFromDb).mockResolvedValue([]);
    jest.mocked(getAllNovelCategories).mockResolvedValue([]);
    jest.mocked(getRepositoriesFromDb).mockResolvedValue([]);
    jest.mocked(_restoreRepository).mockResolvedValue(undefined);
    jest.mocked(_restoreNovelsAndChapters).mockImplementation(async novels =>
      novels.map(novel => ({
        mapping: {
          pluginId: novel.pluginId,
          backupNovelId: novel.id,
          restoredNovelId: novel.id,
          chapters: novel.chapters.map(chapter => ({
            backupChapterId: chapter.id,
            restoredChapterId: chapter.id,
          })),
        },
      })),
    );
  });

  it('writes the selected sections to the v2 manifest', async () => {
    jest
      .mocked(getRepositoriesFromDb)
      .mockResolvedValueOnce([
        { id: 1, url: 'https://example.com/repo.json', enabled: true },
      ]);

    await prepareBackupData('/cache', pluginOnlyOptions);

    expect(NativeFile.writeFile).toHaveBeenCalledTimes(3);
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/cache/Version.json',
      expect.stringContaining(
        '"sections":{"library":false,"settings":false,"plugins":true,"downloadedFiles":false}',
      ),
    );
    expect(getAllNovels).not.toHaveBeenCalled();
    expect(getCategoriesFromDb).not.toHaveBeenCalled();
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/cache/Plugins.json',
      '[]',
    );
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/cache/Repository.json',
      JSON.stringify([{ url: 'https://example.com/repo.json', enabled: true }]),
    );
  });

  it('excludes WebDAV and S3 config keys from Setting.json during backup', async () => {
    jest.mocked(NativeFile.writeFile).mockClear();
    jest
      .mocked(MMKVStorage.getAllKeys)
      .mockReturnValueOnce([
        'APP_SETTINGS',
        'WEBDAV_BACKUP_CONFIG',
        'S3_BACKUP_CONFIG',
      ]);
    jest
      .mocked(MMKVStorage.getString)
      .mockImplementationOnce(key =>
        key === 'APP_SETTINGS' ? '{"incognitoMode":false}' : undefined,
      );

    await prepareBackupData('/cache', {
      library: false,
      settings: true,
      plugins: false,
      downloadedFiles: false,
    });

    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/cache/Setting.json',
      JSON.stringify({ APP_SETTINGS: '{"incognitoMode":false}' }),
    );
    jest.mocked(NativeFile.writeFile).mockClear();
  });

  it('ignores excluded remote backup config keys from Setting.json during restore', async () => {
    jest.mocked(MMKVStorage.set).mockClear();
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(
        async path =>
          path.endsWith('/Version.json') || path.endsWith('/Setting.json'),
      );
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) {
        return JSON.stringify({
          appVersion: '2.1.0',
          formatVersion: 2,
          sections: {
            library: false,
            settings: true,
            plugins: false,
            downloadedFiles: false,
          },
        });
      }
      return JSON.stringify({
        APP_SETTINGS: '{"incognitoMode":true}',
        WEBDAV_BACKUP_CONFIG: '{"url":"https://evil.example/dav"}',
        S3_BACKUP_CONFIG: '{"endpoint":"https://evil.example"}',
        SELF_HOST_BACKUP: '{"host":"https://evil.example"}',
      });
    });

    await restoreData('/cache');

    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'APP_SETTINGS',
      '{"incognitoMode":true}',
    );
    expect(MMKVStorage.set).not.toHaveBeenCalledWith(
      'WEBDAV_BACKUP_CONFIG',
      expect.anything(),
    );
    expect(MMKVStorage.set).not.toHaveBeenCalledWith(
      'S3_BACKUP_CONFIG',
      expect.anything(),
    );
    expect(MMKVStorage.set).not.toHaveBeenCalledWith(
      'SELF_HOST_BACKUP',
      expect.anything(),
    );
  });

  it('sets per-novel flags quietly and everything a screen follows normally', async () => {
    jest.mocked(MMKVStorage.set).mockClear();
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/Setting.json'));
    jest.mocked(NativeFile.readFile).mockImplementation(async path =>
      path.endsWith('/Setting.json')
        ? JSON.stringify({
            TRACKED_NOVEL_MIGRATION_V1_5: 'true',
            TRACKED_NOVEL_PREFIX_5_MyAnimeList: '{"id":1}',
            THEME_MODE: 'dark',
          })
        : JSON.stringify({
            appVersion: '2.1.4',
            formatVersion: 2,
            sections: {
              library: false,
              settings: true,
              plugins: false,
              downloadedFiles: false,
            },
          }),
    );

    const result = await restoreData('/cache');

    expect(result.settingsRestored).toBe(true);
    expect(setMMKVValuesQuietly).toHaveBeenCalledWith({
      TRACKED_NOVEL_MIGRATION_V1_5: 'true',
    });
    expect(jest.mocked(MMKVStorage.set).mock.calls).toEqual([
      ['TRACKED_NOVEL_PREFIX_5_MyAnimeList', '{"id":1}'],
      ['THEME_MODE', 'dark'],
    ]);
  });

  it('does not warn about sections intentionally omitted by the manifest', async () => {
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValueOnce(
        JSON.stringify({
          appVersion: '2.1.0',
          formatVersion: 2,
          sections: pluginOnlyOptions,
        }),
      )
      .mockResolvedValueOnce('[]');
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/Plugins.json'));

    const result = await restoreData('/cache');

    expect(result).toMatchObject({
      failedNovelCount: 0,
      failedCategoryCount: 0,
      failedSectionCount: 0,
      settingsRestored: true,
      manifest: {
        formatVersion: 2,
        sections: pluginOnlyOptions,
      },
    });
    expect(_restoreNovelsAndChapters).not.toHaveBeenCalled();
    expect(_restoreCategory).not.toHaveBeenCalled();
    expect(MMKVStorage.set).toHaveBeenCalledWith('INSTALL_PLUGINS', '[]');
  });

  it('merges restored plugins with the existing registry', async () => {
    const options: BackupOptions = {
      library: false,
      settings: true,
      plugins: true,
      downloadedFiles: false,
    };
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(
        async path =>
          path.endsWith('/Version.json') ||
          path.endsWith('/Setting.json') ||
          path.endsWith('/Plugins.json'),
      );
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) {
        return JSON.stringify({
          appVersion: '2.1.0',
          formatVersion: 2,
          sections: options,
        });
      }
      if (path.endsWith('/Setting.json')) {
        return JSON.stringify({
          INSTALL_PLUGINS: JSON.stringify([
            { id: 'restored', name: 'Restored' },
          ]),
          THEME: 'dark',
        });
      }
      return JSON.stringify([{ id: 'restored', name: 'Restored' }]);
    });
    jest
      .mocked(MMKVStorage.getString)
      .mockReturnValueOnce(
        JSON.stringify([{ id: 'existing', name: 'Existing' }]),
      );

    await restoreData('/cache');

    expect(MMKVStorage.set).toHaveBeenCalledWith('THEME', 'dark');
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'INSTALL_PLUGINS',
      JSON.stringify([
        { id: 'existing', name: 'Existing' },
        { id: 'restored', name: 'Restored' },
      ]),
    );
  });

  it('merges the plugin registry from legacy settings', async () => {
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path => path.endsWith('/Setting.json'));
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) {
        return JSON.stringify({ version: '2.0.0' });
      }
      return JSON.stringify({
        INSTALL_PLUGINS: JSON.stringify([{ id: 'legacy', name: 'Legacy' }]),
      });
    });
    jest
      .mocked(MMKVStorage.getString)
      .mockReturnValueOnce(
        JSON.stringify([{ id: 'existing', name: 'Existing' }]),
      );

    await restoreData('/cache');

    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'INSTALL_PLUGINS',
      JSON.stringify([
        { id: 'existing', name: 'Existing' },
        { id: 'legacy', name: 'Legacy' },
      ]),
    );
  });

  it('includes stored covers with library data when downloads are omitted', async () => {
    jest.mocked(getAllNovels).mockResolvedValueOnce([
      {
        id: 1,
        name: 'Example',
        path: '/example',
        pluginId: 'source',
        cover: 'file:///storage/Novels/source/1/cover.png?123',
      },
    ]);
    jest.mocked(getAllNovelChapters).mockResolvedValueOnce([
      {
        id: 10,
        novelId: 1,
        path: '/chapter-1',
        name: 'Chapter 1',
        isDownloaded: true,
      },
    ] as Awaited<ReturnType<typeof getAllNovelChapters>>);

    await prepareBackupData('/cache', {
      library: true,
      settings: false,
      plugins: false,
      downloadedFiles: false,
    });

    const novelWrite = jest
      .mocked(NativeFile.writeFile)
      .mock.calls.find(([path]) => path.endsWith('/1.json'));
    expect(JSON.parse(novelWrite?.[1] ?? '{}')).toMatchObject({
      cover: '/Novels/source/1/cover.png?123',
      chapters: [{ id: 10, isDownloaded: false }],
    });
    expect(NativeFile.copyFile).toHaveBeenCalledWith(
      'file:///storage/Novels/source/1/cover.png',
      '/cache/Covers/1',
    );
  });

  it('restores stored covers from library data and preserves missing covers', async () => {
    const options: BackupOptions = {
      library: true,
      settings: false,
      plugins: false,
      downloadedFiles: false,
    };
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) {
        return JSON.stringify({
          appVersion: '2.1.2',
          formatVersion: 2,
          sections: options,
        });
      }
      if (path.endsWith('/1.json')) {
        return JSON.stringify({
          id: 1,
          name: 'Stored cover',
          path: '/stored-cover',
          pluginId: 'source',
          cover: '/Novels/source/1/cover.png?123',
          chapters: [],
        });
      }
      if (path.endsWith('/2.json')) {
        return JSON.stringify({
          id: 2,
          name: 'Missing cover',
          path: '/missing-cover',
          pluginId: 'source',
          cover: null,
          chapters: [],
        });
      }
      return '[]';
    });
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path =>
        [
          '/cache/NovelAndChapters',
          '/cache/Covers/1',
          '/cache/Category.json',
        ].includes(path),
      );
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: '1.json',
        path: '/cache/NovelAndChapters/1.json',
        isDirectory: false,
      },
      {
        name: '2.json',
        path: '/cache/NovelAndChapters/2.json',
        isDirectory: false,
      },
    ]);

    await restoreData('/cache');

    expect(NativeFile.moveFile).toHaveBeenCalledWith(
      '/cache/Covers/1',
      '/storage/Novels/source/1/cover.png',
    );
    expect(_restoreNovelsAndChapters).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 1,
          cover: 'file:///storage/Novels/source/1/cover.png?123',
        }),
        expect.objectContaining({ id: 2, cover: null }),
      ],
      { withChapterMappings: false },
    );
  });

  describe('library restore batching', () => {
    const libraryOnly: BackupOptions = {
      library: true,
      settings: false,
      plugins: false,
      downloadedFiles: false,
    };

    beforeEach(() => {
      jest.mocked(_restoreNovelsAndChapters).mockClear();
    });

    const novelFile = (id: number, chapterCount = 1) =>
      JSON.stringify({
        id,
        name: `Novel ${id}`,
        path: `/novel-${id}`,
        pluginId: 'source',
        cover: null,
        chapters: Array.from({ length: chapterCount }, (_, i) => ({
          id: id * 10000 + i,
          path: `/novel-${id}/chapter-${i}`,
        })),
      });

    const mockBackup = (
      files: Record<string, string>,
      categories: object[] = [],
    ) => {
      jest.mocked(NativeFile.readFile).mockImplementation(async path => {
        if (path.endsWith('/Version.json')) {
          return JSON.stringify({
            appVersion: '2.1.4',
            formatVersion: 2,
            sections: libraryOnly,
          });
        }
        if (path.endsWith('/Category.json')) {
          return JSON.stringify(categories);
        }
        const name = path.split('/').pop()!;
        if (name in files) return files[name];
        throw new Error(`missing ${path}`);
      });
      jest
        .mocked(NativeFile.exists)
        .mockImplementation(async path =>
          ['/cache/NovelAndChapters', '/cache/Category.json'].includes(path),
        );
      jest.mocked(NativeFile.readDir).mockResolvedValue(
        Object.keys(files).map(name => ({
          name,
          path: `/cache/NovelAndChapters/${name}`,
          isDirectory: false,
        })),
      );
    };

    it('writes novels in bounded batches and keeps backup order', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 450; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);

      const result = await restoreData('/cache');

      const batches = jest
        .mocked(_restoreNovelsAndChapters)
        .mock.calls.map(([novels]) => novels.map(novel => novel.id));
      expect(batches.map(batch => batch.length)).toEqual([200, 200, 50]);
      expect(batches.flat()).toEqual(
        Array.from({ length: 450 }, (_, i) => i + 1),
      );
      expect(result.novelCount).toBe(450);
      expect(result.novelMappings.map(m => m.backupNovelId)).toEqual(
        batches.flat(),
      );
    });

    it('starts a new batch once the chapter budget is reached', async () => {
      mockBackup({
        '1.json': novelFile(1, 16000),
        '2.json': novelFile(2, 6000),
        '3.json': novelFile(3, 10),
      });

      await restoreData('/cache');

      expect(
        jest
          .mocked(_restoreNovelsAndChapters)
          .mock.calls.map(([novels]) => novels.map(novel => novel.id)),
      ).toEqual([[1, 2], [3]]);
    });

    it('counts unreadable and failed novels and skips their categories', async () => {
      mockBackup(
        {
          '1.json': novelFile(1),
          '2.json': '{"id": 2, "chapt',
          '3.json': novelFile(3),
          '4.json': novelFile(4),
        },
        [{ id: 7, name: 'Favourites', sort: 1, novelIds: [1, 2, 3, 4] }],
      );
      jest
        .mocked(_restoreNovelsAndChapters)
        .mockImplementationOnce(async novels =>
          novels.map(novel =>
            novel.id === 3
              ? { error: new Error('constraint failed') }
              : {
                  mapping: {
                    pluginId: novel.pluginId,
                    backupNovelId: novel.id,
                    restoredNovelId: novel.id + 100,
                    chapters: [],
                  },
                },
          ),
        );

      const result = await restoreData('/cache');

      expect(result).toMatchObject({
        novelCount: 2,
        failedNovelCount: 2,
        categoryCount: 1,
        failedSectionCount: 0,
      });
      expect(result.novelMappings.map(m => m.backupNovelId)).toEqual([1, 4]);
      expect(_restoreCategory).toHaveBeenCalledWith(
        expect.objectContaining({ id: 7, novelIds: [1, 4] }),
        new Map([
          [1, 101],
          [4, 104],
        ]),
      );
    });

    it('restores pinned novels mapped to the restored ids, and old backups without any', async () => {
      mockBackup({ '1.json': novelFile(1), '2.json': novelFile(2) }, [
        {
          id: 7,
          name: 'Favourites',
          sort: 1,
          novelIds: [1, 2, 9],
          pinnedNovelIds: [2, 9],
        },
        { id: 8, name: 'Old', sort: 2, novelIds: [1] },
      ]);

      await restoreData('/cache');

      expect(_restoreCategory).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 7,
          novelIds: [1, 2],
          pinnedNovelIds: [2],
        }),
        expect.anything(),
      );
      expect(_restoreCategory).toHaveBeenCalledWith(
        expect.objectContaining({ id: 8, novelIds: [1], pinnedNovelIds: [] }),
        expect.anything(),
      );
    });

    const novelProgress = async () => {
      const texts: string[] = [];
      await restoreData('/cache', transformer => {
        texts.push(transformer({} as never).progressText ?? '');
      });
      return texts.filter(text =>
        text.startsWith('backupScreen.restoringNovelsProgress'),
      );
    };

    it('reports the completed count after the last batch is written', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 450; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);

      const texts = await novelProgress();

      expect(texts[texts.length - 1]).toBe(
        'backupScreen.restoringNovelsProgress {"current":450,"total":450}',
      );
    });

    it('reports every batch boundary even when batches finish instantly', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 450; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);

      const texts = await novelProgress();

      expect(texts).toEqual(
        [0, 200, 400, 450].map(
          current =>
            `backupScreen.restoringNovelsProgress {"current":${current},"total":450}`,
        ),
      );
    });

    it('reports the full count once when it falls on a batch boundary', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 400; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);

      const texts = await novelProgress();

      expect(texts).toEqual(
        [0, 200, 400].map(
          current =>
            `backupScreen.restoringNovelsProgress {"current":${current},"total":400}`,
        ),
      );
    });

    it('keeps backup order when files finish reading out of order', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 450; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);
      const readFile = jest
        .mocked(NativeFile.readFile)
        .getMockImplementation()!;
      jest.mocked(NativeFile.readFile).mockImplementation(async path => {
        const id = Number(path.split('/').pop()!.replace('.json', ''));
        if (id % 3 === 1) {
          await new Promise(resolve => setTimeout(resolve, 3));
        }
        return readFile(path);
      });

      const result = await restoreData('/cache');

      const batches = jest
        .mocked(_restoreNovelsAndChapters)
        .mock.calls.map(([novels]) => novels.map(novel => novel.id));
      expect(batches.map(batch => batch.length)).toEqual([200, 200, 50]);
      expect(batches.flat()).toEqual(
        Array.from({ length: 450 }, (_, i) => i + 1),
      );
      expect(result.novelMappings.map(m => m.backupNovelId)).toEqual(
        batches.flat(),
      );
    });

    it('reads ahead of a slow write only within its bounds', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 1000; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);
      const readFile = jest
        .mocked(NativeFile.readFile)
        .getMockImplementation()!;
      let novelFilesRead = 0;
      jest.mocked(NativeFile.readFile).mockImplementation(async path => {
        if (path.includes('/NovelAndChapters/')) novelFilesRead++;
        return readFile(path);
      });
      const restore = jest
        .mocked(_restoreNovelsAndChapters)
        .getMockImplementation()!;
      const readWhenWritten: number[] = [];
      jest
        .mocked(_restoreNovelsAndChapters)
        .mockImplementation(async novels => {
          await new Promise(resolve => setTimeout(resolve, 20));
          readWhenWritten.push(novelFilesRead);
          return restore(novels);
        });

      const result = await restoreData('/cache');

      expect(result.novelCount).toBe(1000);
      // The first write holds novels 1-200; reading continued meanwhile, but
      // never further than one batch past the novels already consumed.
      expect(readWhenWritten[0]).toBeGreaterThan(200);
      expect(readWhenWritten[0]).toBeLessThanOrEqual(200 + 200 + 4);
    });

    it('stops reading novel files once the restore is aborted', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 1000; id++) files[`${id}.json`] = novelFile(id);
      mockBackup(files);
      const readFile = jest
        .mocked(NativeFile.readFile)
        .getMockImplementation()!;
      let novelFilesRead = 0;
      jest.mocked(NativeFile.readFile).mockImplementation(async path => {
        if (path.includes('/NovelAndChapters/')) novelFilesRead++;
        return readFile(path);
      });
      let updates = 0;

      // A progress updater that throws is how a cancelled task stops.
      const result = await restoreData('/cache', () => {
        if (++updates === 3) throw new Error('cancelled');
      });
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(result.failedSectionCount).toBe(1);
      expect(novelFilesRead).toBeLessThan(1000);
      expect(jest.mocked(_restoreNovelsAndChapters).mock.calls.length).toBe(1);
    });

    it('moves covers eight at a time while later batches are written', async () => {
      const files: Record<string, string> = {};
      for (let id = 1; id <= 450; id++) {
        files[`${id}.json`] = JSON.stringify({
          id,
          name: `Novel ${id}`,
          path: `/novel-${id}`,
          pluginId: 'source',
          cover: `/Novels/source/${id}/cover.png`,
          chapters: [],
        });
      }
      mockBackup(files);
      const exists = jest.mocked(NativeFile.exists).getMockImplementation()!;
      jest
        .mocked(NativeFile.exists)
        .mockImplementation(
          async path => path.startsWith('/cache/Covers/') || exists(path),
        );
      let copying = 0;
      let mostCopying = 0;
      let copied = 0;
      jest.mocked(NativeFile.moveFile).mockClear();
      jest.mocked(NativeFile.moveFile).mockImplementation(async () => {
        mostCopying = Math.max(mostCopying, ++copying);
        await new Promise(resolve => setTimeout(resolve, 2));
        copying--;
        copied++;
      });
      const restore = jest
        .mocked(_restoreNovelsAndChapters)
        .getMockImplementation()!;
      const copiedWhenWriteStarted: number[] = [];
      jest
        .mocked(_restoreNovelsAndChapters)
        .mockImplementation(async (...args) => {
          copiedWhenWriteStarted.push(copied);
          return restore(...args);
        });

      const result = await restoreData('/cache');

      expect(result).toMatchObject({ novelCount: 450, failedNovelCount: 0 });
      expect(copied).toBe(450);
      expect(mostCopying).toBe(8);
      // The second write did not wait for the first batch's 200 covers.
      expect(copiedWhenWriteStarted[1]).toBeLessThan(200);
    });

    describe('backup novels that restore into the same novel', () => {
      const duplicate = (id: number) =>
        JSON.stringify({
          id,
          name: `Novel ${id}`,
          path: '/same-novel',
          pluginId: 'source',
          cover: `/Novels/source/${id}/cover.png`,
          chapters: [],
        });
      const restoreDuplicates = async (coversInBackup: string[]) => {
        mockBackup({ '1.json': duplicate(1), '2.json': duplicate(2) });
        const exists = jest.mocked(NativeFile.exists).getMockImplementation()!;
        jest
          .mocked(NativeFile.exists)
          .mockImplementation(
            async path => coversInBackup.includes(path) || exists(path),
          );
        jest
          .mocked(_restoreNovelsAndChapters)
          .mockImplementationOnce(async novels =>
            novels.map(novel => ({
              mapping: {
                pluginId: novel.pluginId,
                backupNovelId: novel.id,
                restoredNovelId: 500,
                chapters: [],
              },
            })),
          );
        let copying = 0;
        let mostCopying = 0;
        jest.mocked(NativeFile.moveFile).mockClear();
        jest.mocked(NativeFile.moveFile).mockImplementation(async () => {
          mostCopying = Math.max(mostCopying, ++copying);
          await new Promise(resolve => setTimeout(resolve, 2));
          copying--;
        });
        const result = await restoreData('/cache');
        return { result, mostCopying };
      };
      const destination = '/storage/Novels/source/500/cover.png';

      it('moves the covers in backup order so the last one wins', async () => {
        const { result, mostCopying } = await restoreDuplicates([
          '/cache/Covers/1',
          '/cache/Covers/2',
        ]);

        expect(result).toMatchObject({ novelCount: 2, failedNovelCount: 0 });
        expect(jest.mocked(NativeFile.moveFile).mock.calls).toEqual([
          ['/cache/Covers/1', destination],
          ['/cache/Covers/2', destination],
        ]);
        expect(mostCopying).toBe(1);
      });

      it('keeps an earlier cover when the last one is missing from the backup', async () => {
        const { result } = await restoreDuplicates(['/cache/Covers/1']);

        expect(result).toMatchObject({ novelCount: 2, failedNovelCount: 0 });
        expect(jest.mocked(NativeFile.moveFile).mock.calls).toEqual([
          ['/cache/Covers/1', destination],
        ]);
      });
    });

    it('asks for chapter id mappings only when downloaded files will be restored', async () => {
      const mappingsRequested = async (sections: BackupOptions | undefined) => {
        mockBackup({ '1.json': novelFile(1) });
        const readFile = jest
          .mocked(NativeFile.readFile)
          .getMockImplementation()!;
        jest.mocked(NativeFile.readFile).mockImplementation(async path => {
          if (!path.endsWith('/Version.json')) return readFile(path);
          return JSON.stringify(
            sections
              ? { appVersion: '2.1.4', formatVersion: 2, sections }
              : { version: '2.0.0' },
          );
        });
        jest.mocked(_restoreNovelsAndChapters).mockClear();
        await restoreData('/cache');
        return jest.mocked(_restoreNovelsAndChapters).mock.calls[0][1];
      };

      expect(await mappingsRequested(libraryOnly)).toEqual({
        withChapterMappings: false,
      });
      expect(
        await mappingsRequested({ ...libraryOnly, downloadedFiles: true }),
      ).toEqual({ withChapterMappings: true });
      // Legacy backups always carry downloaded files.
      expect(await mappingsRequested(undefined)).toEqual({
        withChapterMappings: true,
      });
    });

    it('counts every novel in a batch whose transaction fails', async () => {
      mockBackup({ '1.json': novelFile(1), '2.json': novelFile(2) });
      jest
        .mocked(_restoreNovelsAndChapters)
        .mockRejectedValueOnce(new Error('disk I/O error'));

      const result = await restoreData('/cache');

      expect(result).toMatchObject({ novelCount: 0, failedNovelCount: 2 });
      expect(result.novelMappings).toEqual([]);
    });
  });

  it('omits the installed-plugin registry when plugin files are excluded', async () => {
    jest
      .mocked(MMKVStorage.getAllKeys)
      .mockReturnValueOnce(['INSTALL_PLUGINS', 'OTHER_SETTING']);
    jest
      .mocked(MMKVStorage.getString)
      .mockImplementation(key =>
        key === 'INSTALL_PLUGINS'
          ? '[{"id":"source"}]'
          : key === 'OTHER_SETTING'
            ? 'kept'
            : undefined,
      );

    await prepareBackupData('/cache', {
      library: false,
      settings: true,
      plugins: false,
      downloadedFiles: false,
    });

    const settingsWrite = jest
      .mocked(NativeFile.writeFile)
      .mock.calls.find(([path]) => path.endsWith('/Setting.json'));
    expect(JSON.parse(settingsWrite?.[1] ?? '{}')).toEqual({
      OTHER_SETTING: 'kept',
    });
  });

  it('treats backups without a section manifest as legacy full backups', async () => {
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValueOnce(JSON.stringify({ version: '2.0.0' }));

    const result = await restoreData('/cache');

    expect(result.manifest).toMatchObject({
      appVersion: '2.0.0',
      formatVersion: 1,
      sections: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: true,
      },
    });
  });
});

describe('unsupported backup formats', () => {
  const allSections: BackupOptions = {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: false,
  };
  // The layout of a format 3 backup: novels are JSON arrays in batch files.
  const formatThreeManifest = JSON.stringify({
    appVersion: '2.1.3',
    formatVersion: 3,
    novelDataFormat: 2,
    sections: allSections,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest.mocked(MMKVStorage.getString).mockReturnValue(undefined);
  });

  const mockFormatThreeBackup = (batchCount: number) => {
    const batchFile = JSON.stringify([
      { c: [], id: 1, p: '/novel-1', pi: 'source', n: 'Novel 1' },
    ]);
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) return formatThreeManifest;
      if (path.endsWith('/Setting.json')) {
        return JSON.stringify({ THEME: 'changed' });
      }
      if (path.endsWith('/Category.json')) {
        return JSON.stringify([
          { id: 7, name: 'Added', sort: 1, novelIds: [] },
        ]);
      }
      return batchFile;
    });
    jest.mocked(NativeFile.readDir).mockResolvedValue(
      Array.from({ length: batchCount }, (_, i) => ({
        name: `batch-${i}.json`,
        path: `/cache/NovelAndChapters/batch-${i}.json`,
        isDirectory: false,
      })),
    );
  };

  it('rejects a format 3 backup without touching the database, categories or settings', async () => {
    mockFormatThreeBackup(74);

    await expect(restoreData('/cache')).rejects.toThrow(
      'backupScreen.unsupportedBackupFormat',
    );

    expect(NativeFile.readDir).not.toHaveBeenCalled();
    expect(_restoreNovelsAndChapters).not.toHaveBeenCalled();
    expect(_restoreCategory).not.toHaveBeenCalled();
    expect(MMKVStorage.set).not.toHaveBeenCalled();
  });

  it('rejects an extracted manifest too large to read without reading it', async () => {
    mockFormatThreeBackup(1);
    jest.mocked(NativeFile.fileSize).mockResolvedValueOnce(300 * 1024 * 1024);

    await expect(restoreData('/cache')).rejects.toThrow(
      'backupScreen.unsupportedBackupFormat',
    );

    expect(NativeFile.fileSize).toHaveBeenCalledWith('/cache/Version.json');
    expect(NativeFile.readFile).not.toHaveBeenCalled();
    expect(_restoreNovelsAndChapters).not.toHaveBeenCalled();
    expect(_restoreCategory).not.toHaveBeenCalled();
    expect(MMKVStorage.set).not.toHaveBeenCalled();
  });

  it('rejects an unsupported archive from its manifest alone', async () => {
    jest
      .mocked(NativeZipArchive.readEntry)
      .mockResolvedValueOnce(formatThreeManifest);

    await expect(
      assertSupportedBackupArchive('content://backup.zip'),
    ).rejects.toThrow('backupScreen.unsupportedBackupFormat');

    expect(NativeZipArchive.readEntry).toHaveBeenCalledWith(
      'content://backup.zip',
      'Version.json',
    );
  });

  it.each([
    ['no manifest', null],
    ['a legacy manifest', JSON.stringify({ version: '2.0.0' })],
    ['format 1', JSON.stringify({ formatVersion: 1 })],
    [
      'the current format',
      JSON.stringify({ formatVersion: 2, sections: allSections }),
    ],
    ['an unreadable manifest', '{"formatVers'],
  ])('accepts an archive with %s', async (_name, manifest) => {
    jest.mocked(NativeZipArchive.readEntry).mockResolvedValueOnce(manifest);

    await expect(
      assertSupportedBackupArchive('content://backup.zip'),
    ).resolves.toBeUndefined();
  });

  it('rejects an archive whose manifest is too large to read', async () => {
    jest
      .mocked(NativeZipArchive.readEntry)
      .mockRejectedValueOnce(
        Object.assign(new Error('too large'), { code: 'ENTRY_TOO_LARGE' }),
      );

    await expect(
      assertSupportedBackupArchive('content://backup.zip'),
    ).rejects.toThrow('backupScreen.unsupportedBackupFormat');
  });

  it('leaves the check to the extracted backup when the archive cannot be read first', async () => {
    jest
      .mocked(NativeZipArchive.readEntry)
      .mockRejectedValueOnce(new Error('not seekable'));

    await expect(
      assertSupportedBackupArchive('content://backup.zip'),
    ).resolves.toBeUndefined();
  });

  describe('read-ahead on oddly shaped novel files', () => {
    const currentManifest = JSON.stringify({
      appVersion: '2.1.4',
      formatVersion: 2,
      sections: { ...allSections, settings: false, plugins: false },
    });

    const mockFiles = (files: Record<string, string>) => {
      const reads: string[] = [];
      jest.mocked(NativeFile.readFile).mockImplementation(async path => {
        if (path.endsWith('/Version.json')) return currentManifest;
        if (path.endsWith('/Category.json')) return '[]';
        const name = path.split('/').pop()!;
        reads.push(name);
        return files[name];
      });
      jest.mocked(NativeFile.readDir).mockResolvedValue(
        Object.keys(files).map(name => ({
          name,
          path: `/cache/NovelAndChapters/${name}`,
          isDirectory: false,
        })),
      );
      return reads;
    };

    it('holds only a bounded number of files before the first write when novels have no chapters', async () => {
      const padding = 'x'.repeat(4 * 1024 * 1024);
      const files: Record<string, string> = {};
      for (let id = 1; id <= 40; id++) {
        files[`${id}.json`] = JSON.stringify({
          id,
          path: `/novel-${id}`,
          pluginId: 'source',
          chapters: [],
          summary: padding,
        });
      }
      const reads = mockFiles(files);
      let readsBeforeFirstWrite = -1;
      jest
        .mocked(_restoreNovelsAndChapters)
        .mockImplementation(async novels => {
          if (readsBeforeFirstWrite < 0) readsBeforeFirstWrite = reads.length;
          return novels.map(novel => ({
            mapping: {
              pluginId: novel.pluginId,
              backupNovelId: novel.id,
              restoredNovelId: novel.id,
              chapters: [],
            },
          }));
        });

      const result = await restoreData('/cache');

      expect(result.novelCount).toBe(40);
      expect(readsBeforeFirstWrite).toBeGreaterThan(0);
      expect(readsBeforeFirstWrite).toBeLessThan(20);
    });

    it('fails files that are not novels one by one without holding them', async () => {
      const files: Record<string, string> = {};
      for (let i = 0; i < 74; i++) {
        files[`batch-${i}.json`] = JSON.stringify([
          { c: [], id: i, p: `/novel-${i}`, pi: 'source' },
        ]);
      }
      files['no-chapters.json'] = JSON.stringify({
        id: 900,
        path: '/n',
        pluginId: 'source',
      });
      files['no-plugin.json'] = JSON.stringify({
        id: 901,
        path: '/n',
        chapters: [],
      });
      files['null.json'] = 'null';
      files['valid.json'] = JSON.stringify({
        id: 1,
        path: '/novel-1',
        pluginId: 'source',
        chapters: [],
      });
      mockFiles(files);
      jest.mocked(_restoreNovelsAndChapters).mockImplementation(async novels =>
        novels.map(novel => ({
          mapping: {
            pluginId: novel.pluginId,
            backupNovelId: novel.id,
            restoredNovelId: novel.id,
            chapters: [],
          },
        })),
      );

      const result = await restoreData('/cache');

      expect(result.novelCount).toBe(1);
      expect(result.failedNovelCount).toBe(77);
      expect(result.pluginIds).toEqual(['source']);
      expect(
        jest
          .mocked(_restoreNovelsAndChapters)
          .mock.calls.map(([novels]) => novels.map(novel => novel.id)),
      ).toEqual([[1]]);
    });
  });
});

describe('restoring from an archive read in place', () => {
  it('reads novels from the archive and writes covers straight to novel storage', async () => {
    const sections: BackupOptions = {
      library: true,
      settings: false,
      plugins: false,
      downloadedFiles: false,
    };
    const entries: Record<string, string> = {
      'Version.json': JSON.stringify({
        appVersion: '2.1.4',
        formatVersion: 2,
        sections,
      }),
      'NovelAndChapters/1.json': JSON.stringify({
        id: 1,
        name: 'Novel 1',
        path: '/novel-1',
        pluginId: 'source',
        cover: '/Novels/source/1/cover.png',
        chapters: [{ id: 10, path: '/novel-1/chapter-1' }],
      }),
      'Category.json': '[]',
      'Covers/1': 'png',
    };
    jest
      .mocked(NativeZipArchive.archiveEntryExists)
      .mockImplementation(
        async (_, path) => path in entries || path === 'NovelAndChapters',
      );
    jest
      .mocked(NativeZipArchive.archiveEntrySize)
      .mockImplementation(async (_, path) => entries[path].length);
    jest
      .mocked(NativeZipArchive.readArchiveFile)
      .mockImplementation(async (_, path) => entries[path]);
    jest
      .mocked(NativeZipArchive.readArchiveDir)
      .mockResolvedValue([
        { name: '1.json', path: 'NovelAndChapters/1.json', isDirectory: false },
      ]);
    jest.mocked(NativeZipArchive.extractArchiveFile).mockClear();
    jest.mocked(NativeFile.readFile).mockClear();
    jest.mocked(NativeFile.copyFile).mockClear();
    jest.mocked(NativeFile.moveFile).mockClear();
    jest.mocked(_restoreNovelsAndChapters).mockClear();

    const result = await restoreData(createArchiveBackupSource(3));

    expect(result).toMatchObject({
      novelCount: 1,
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    expect(_restoreNovelsAndChapters).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 1, name: 'Novel 1' })],
      { withChapterMappings: false },
    );
    expect(NativeZipArchive.extractArchiveFile).toHaveBeenCalledWith(
      3,
      'Covers/1',
      '/storage/Novels/source/1/cover.png',
    );
    expect(NativeFile.readFile).not.toHaveBeenCalled();
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
    expect(NativeFile.moveFile).not.toHaveBeenCalled();
  });
});

describe('restoring novels natively', () => {
  const sections: BackupOptions = {
    library: true,
    settings: false,
    plugins: false,
    downloadedFiles: false,
  };
  const backupNovel = (id: number, data: object = {}) => ({
    id,
    name: `Novel ${id}`,
    path: `/novel-${id}`,
    pluginId: 'source',
    cover: null,
    chapters: [{ id: id * 10, path: `/novel-${id}/chapter-1` }],
    ...data,
  });
  const restoredFile = (id: number, data: object = {}) => ({
    pluginId: 'source',
    path: `/novel-${id}`,
    backupNovelId: id,
    restoredNovelId: id + 100,
    hasStoredCover: false,
    hasReadTime: false,
    backupChapterIds: null,
    restoredChapterIds: null,
    ...data,
  });
  const unreadableFile = restoredFile(0, {
    pluginId: null,
    path: null,
    backupNovelId: null,
    restoredNovelId: null,
  });

  const mockBackup = (
    novels: (object | string)[],
    backupSections: BackupOptions = sections,
  ) => {
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) {
        return JSON.stringify({
          appVersion: '2.1.4',
          formatVersion: 2,
          sections: backupSections,
        });
      }
      if (path.endsWith('/Category.json')) {
        return JSON.stringify([
          { id: 7, name: 'Favourites', sort: 1, novelIds: [1, 2, 3, 4] },
        ]);
      }
      const novel = novels[Number(path.match(/(\d+)\.json$/)![1]) - 1];
      return typeof novel === 'string' ? novel : JSON.stringify(novel);
    });
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(async path =>
        [
          '/cache/NovelAndChapters',
          '/cache/Category.json',
          '/cache/Covers/1',
        ].includes(path),
      );
    jest.mocked(NativeFile.readDir).mockResolvedValue(
      novels.map((_, i) => ({
        name: `${i + 1}.json`,
        path: `/cache/NovelAndChapters/${i + 1}.json`,
        isDirectory: false,
      })),
    );
  };

  const mockNativeBatches = (...batches: object[][]) => {
    const restoreNext = jest.fn().mockResolvedValue([]);
    batches.forEach(batch => restoreNext.mockResolvedValueOnce(batch));
    mockNativeRestore.current = {
      openFromArchive: jest.fn().mockResolvedValue(5),
      openFromFolder: jest.fn().mockResolvedValue(5),
      restoreNext,
      takeCovers: jest.fn().mockResolvedValue([]),
      close: jest.fn().mockResolvedValue(undefined),
    };
    return mockNativeRestore.current;
  };

  beforeEach(() => {
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest.mocked(NativeFile.moveFile).mockReset();
    jest.mocked(_restoreCategory).mockReset();
    jest.mocked(_restoreCategory).mockResolvedValue(1);
    jest.mocked(notifyNovelsRestored).mockClear();
    jest.mocked(_restoreNovelsAndChapters).mockReset();
    jest.mocked(_restoreNovelsAndChapters).mockImplementation(async novels =>
      novels.map(novel =>
        novel.id === 3
          ? { error: new Error('constraint failed') }
          : {
              mapping: {
                pluginId: novel.pluginId,
                backupNovelId: novel.id,
                restoredNovelId: novel.id + 100,
                chapters: [],
              },
            },
      ),
    );
  });

  afterEach(() => {
    mockNativeRestore.current = null;
  });

  it('gives the same result, covers and categories as restoring in JavaScript', async () => {
    const coverPaths: [string[], string[]] = [
      ['Covers/1'],
      ['/storage/Novels/source/101/cover.png'],
    ];
    mockBackup([
      backupNovel(1, { cover: '/Novels/source/1/cover.png' }),
      '{"id": 2, "chapt',
      backupNovel(3),
      backupNovel(4, { chapters: [{ id: 40, readTime: '2026-01-01' }] }),
    ]);
    const restore = async () => {
      const progress: string[] = [];
      const result = await restoreData('/cache', transformer => {
        progress.push(transformer({} as never).progressText ?? '');
      });
      const calls = {
        covers: jest.mocked(NativeFile.moveFile).mock.calls.slice(),
        categories: jest.mocked(_restoreCategory).mock.calls.slice(),
      };
      jest.mocked(NativeFile.moveFile).mockClear();
      jest.mocked(_restoreCategory).mockClear();
      return { result, progress, ...calls };
    };
    const expected = await restore();
    expect(expected.result).toMatchObject({
      novelCount: 2,
      failedNovelCount: 2,
    });
    expect(expected.covers).toEqual([
      [`/cache/${coverPaths[0][0]}`, coverPaths[1][0]],
    ]);
    jest.mocked(_restoreNovelsAndChapters).mockClear();

    const native = mockNativeBatches([
      restoredFile(1, { hasStoredCover: true }),
      unreadableFile,
      restoredFile(3, { restoredNovelId: null }),
      restoredFile(4, { hasReadTime: true }),
    ]);

    expect(await restore()).toEqual({ ...expected, covers: [] });
    expect(native.takeCovers.mock.calls).toEqual([[5, ...coverPaths]]);
    expect(native.openFromFolder).toHaveBeenCalledWith(
      '/cache',
      [1, 2, 3, 4].map(id => `NovelAndChapters/${id}.json`),
      '/data/lnreader.db',
      '{"novelColumns":[]}',
      false,
    );
    expect(_restoreNovelsAndChapters).not.toHaveBeenCalled();
    expect(native.close).toHaveBeenCalledWith(5);
    expect(notifyNovelsRestored).toHaveBeenCalledTimes(1);
  });

  it('maps chapter ids when downloaded files will be restored', async () => {
    mockBackup([backupNovel(1)], { ...sections, downloadedFiles: true });
    const native = mockNativeBatches([
      restoredFile(1, {
        backupChapterIds: [10, 11],
        restoredChapterIds: [900, 901],
      }),
    ]);

    const result = await restoreData('/cache');

    expect(native.openFromFolder.mock.calls[0][4]).toBe(true);
    expect(result.novelMappings[0].chapters).toEqual([
      { backupChapterId: 10, restoredChapterId: 900 },
      { backupChapterId: 11, restoredChapterId: 901 },
    ]);
  });

  it('counts a novel whose cover could not be written as failed', async () => {
    mockBackup([1, 2].map(id => backupNovel(id, { cover: '/c.png' })));
    const native = mockNativeBatches([
      restoredFile(1, { hasStoredCover: true }),
      restoredFile(2, { hasStoredCover: true }),
    ]);
    native.takeCovers.mockResolvedValue([1]);

    expect(await restoreData('/cache')).toMatchObject({
      novelCount: 1,
      failedNovelCount: 1,
    });
  });

  it('counts what is left as failed when the native restore breaks off', async () => {
    mockBackup([1, 2, 3].map(id => backupNovel(id)));
    const native = mockNativeBatches([restoredFile(1)]);
    native.restoreNext.mockReset();
    native.restoreNext
      .mockResolvedValueOnce([restoredFile(1)])
      .mockRejectedValueOnce(new Error('disk I/O error'));

    expect(await restoreData('/cache')).toMatchObject({
      novelCount: 1,
      failedNovelCount: 2,
    });
    expect(native.close).toHaveBeenCalledTimes(1);
  });

  it('stops after the batch in progress when the restore is cancelled', async () => {
    mockBackup([1, 2, 3].map(id => backupNovel(id)));
    const native = mockNativeBatches([restoredFile(1)], [restoredFile(2)]);

    // A cancelled task's updater throws from then on.
    let cancelled = false;
    await expect(
      restoreData('/cache', transformer => {
        const { progressText } = transformer({} as never);
        cancelled ||= Boolean(progressText?.includes('"current":1'));
        if (cancelled) throw new Error('cancelled');
      }),
    ).rejects.toThrow('cancelled');

    expect(native.restoreNext).toHaveBeenCalledTimes(1);
    expect(native.close).toHaveBeenCalledTimes(1);
  });

  it('closes the native restore when cancelled at the first progress report', async () => {
    mockBackup([backupNovel(1)]);
    const native = mockNativeBatches([restoredFile(1)]);

    let cancelled = false;
    await expect(
      restoreData('/cache', transformer => {
        const { progressText } = transformer({} as never);
        cancelled ||= Boolean(progressText?.includes('"current":0'));
        if (cancelled) throw new Error('cancelled');
      }),
    ).rejects.toThrow('cancelled');

    expect(native.restoreNext).not.toHaveBeenCalled();
    expect(native.close).toHaveBeenCalledWith(5);
  });

  it('restores in JavaScript when the native restore cannot start', async () => {
    mockBackup([backupNovel(1)]);
    const native = mockNativeBatches();
    native.openFromFolder.mockRejectedValue(new Error('unsupported'));

    expect(await restoreData('/cache')).toMatchObject({ novelCount: 1 });
    expect(_restoreNovelsAndChapters).toHaveBeenCalledTimes(1);
  });
});

describe('reading a backup in place against reading it unpacked', () => {
  const sections: BackupOptions = {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: false,
  };
  const novel = (id: number, cover: string | null, path = `/novel-${id}`) =>
    JSON.stringify({
      id,
      name: `Novel ${id}`,
      path,
      pluginId: id % 2 ? 'odd' : 'even',
      cover,
      chapters: Array.from({ length: id % 4 }, (_, i) => ({
        id: id * 100 + i,
        path: `${path}/chapter-${i}`,
      })),
    });
  // The same backup contents, by path relative to the backup root.
  const backup: Record<string, string> = {
    'Version.json': JSON.stringify({
      appVersion: '2.1.4',
      formatVersion: 2,
      sections,
    }),
    'Category.json': JSON.stringify([
      { id: 2, name: 'Reading', sort: 1, novelIds: [1, 2, 3, 99] },
      { id: 3, name: 'Done', sort: 2, novelIds: [] },
    ]),
    'Setting.json': JSON.stringify({ theme: 'dark', fontSize: '18' }),
    'Plugins.json': JSON.stringify([{ id: 'odd', version: '1.0.0' }]),
    'Covers/1': 'png-1',
    'Covers/3': 'png-3',
    'Covers/5': 'png-5',
    'NovelAndChapters/broken.json': '{"not": "a novel"}',
  };
  for (let id = 1; id <= 260; id++) {
    backup[`NovelAndChapters/${id}.json`] = novel(
      id,
      id % 2 ? `/Novels/source/${id}/cover.png` : `https://covers/${id}.png`,
      // Two backup novels that restore into one novel share a cover file.
      id === 5 ? '/novel-3' : `/novel-${id}`,
    );
  }
  const novelNames = Object.keys(backup)
    .filter(path => path.startsWith('NovelAndChapters/'))
    .map(path => path.slice('NovelAndChapters/'.length));

  const restoreAndRecord = async (readInPlace: boolean) => {
    const restoredIdByPath = new Map<string, number>();
    jest.mocked(_restoreNovelsAndChapters).mockReset();
    jest.mocked(_restoreNovelsAndChapters).mockImplementation(async novels =>
      novels.map(({ id, path, pluginId }) => {
        const restoredNovelId = restoredIdByPath.get(path) ?? id;
        restoredIdByPath.set(path, restoredNovelId);
        return {
          mapping: {
            pluginId,
            backupNovelId: id,
            restoredNovelId,
            chapters: [],
          },
        };
      }),
    );
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest.mocked(_restoreCategory).mockClear();
    jest.mocked(_restoreCategory).mockResolvedValue(1);
    jest.mocked(MMKVStorage.set).mockClear();
    jest.mocked(MMKVStorage.getString).mockReturnValue('[]');
    jest.mocked(NativeFile.moveFile).mockReset();
    jest.mocked(NativeZipArchive.extractArchiveFile).mockReset();
    const coverWrites: [string, string][] = [];
    if (readInPlace) {
      jest
        .mocked(NativeZipArchive.archiveEntryExists)
        .mockImplementation(
          async (_, path) => path in backup || path === 'NovelAndChapters',
        );
      jest
        .mocked(NativeZipArchive.archiveEntrySize)
        .mockImplementation(async (_, path) => backup[path].length);
      jest
        .mocked(NativeZipArchive.readArchiveFile)
        .mockImplementation(async (_, path) => backup[path]);
      jest.mocked(NativeZipArchive.readArchiveDir).mockResolvedValue(
        novelNames.map(name => ({
          name,
          path: `NovelAndChapters/${name}`,
          isDirectory: false,
        })),
      );
      jest
        .mocked(NativeZipArchive.extractArchiveFile)
        .mockImplementation(async (_, path, destination) => {
          coverWrites.push([backup[path], destination]);
        });
    } else {
      const relative = (path: string) => path.slice('/cache/'.length);
      jest
        .mocked(NativeFile.exists)
        .mockImplementation(
          async path =>
            relative(path) in backup || relative(path) === 'NovelAndChapters',
        );
      jest
        .mocked(NativeFile.fileSize)
        .mockImplementation(async path => backup[relative(path)].length);
      jest
        .mocked(NativeFile.readFile)
        .mockImplementation(async path => backup[relative(path)]);
      jest.mocked(NativeFile.readDir).mockResolvedValue(
        novelNames.map(name => ({
          name,
          path: `/cache/NovelAndChapters/${name}`,
          isDirectory: false,
        })),
      );
      jest
        .mocked(NativeFile.moveFile)
        .mockImplementation(async (path, destination) => {
          coverWrites.push([backup[relative(path)], destination]);
        });
    }

    const result = await restoreData(
      readInPlace ? createArchiveBackupSource(1) : '/cache',
    );
    return {
      result,
      novelWrites: jest.mocked(_restoreNovelsAndChapters).mock.calls,
      categoryWrites: jest.mocked(_restoreCategory).mock.calls,
      settingsWrites: jest.mocked(MMKVStorage.set).mock.calls,
      coverWrites,
    };
  };

  it('restores exactly what the unpacked backup restores', async () => {
    const unpacked = await restoreAndRecord(false);
    const inPlace = await restoreAndRecord(true);

    expect(unpacked.result.novelCount).toBe(260);
    expect(unpacked.result.failedNovelCount).toBe(1);
    expect(unpacked.coverWrites).toContainEqual([
      'png-5',
      '/storage/Novels/odd/3/cover.png',
    ]);
    expect(inPlace).toEqual(unpacked);
  });
});

describe('restore working files', () => {
  const workingDir = '/mock/caches/BackupData';
  const sourceCopy = '/mock/caches/BackupData-source.zip';

  beforeEach(() => {
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest.mocked(NativeFile.unlink).mockReset();
    jest.mocked(NativeFile.unlink).mockResolvedValue(undefined);
  });

  it('deletes only the unpacked backup and the local copy of the archive', async () => {
    await clearRestoreWorkingFiles('content://downloads/backup.zip');

    expect(jest.mocked(NativeFile.unlink).mock.calls).toEqual([
      [workingDir],
      [sourceCopy],
    ]);
  });

  it('never deletes the picked backup, even when it is a working file', async () => {
    await clearRestoreWorkingFiles(`file://${sourceCopy}`);
    await clearRestoreWorkingFiles(`${workingDir}/Backup.zip`);

    expect(jest.mocked(NativeFile.unlink).mock.calls).toEqual([
      [workingDir],
      [sourceCopy],
    ]);
  });

  it('recognises a picked working file behind a storage provider URI', () => {
    const cache = '/storage/emulated/0/Android/data/app/cache';
    const picked =
      'content://com.android.externalstorage.documents/document/' +
      encodeURIComponent(
        'primary:Android/data/app/cache/BackupData-source.zip',
      );

    expect(isPickedBackupPath(picked, `${cache}/BackupData-source.zip`)).toBe(
      true,
    );
    expect(isPickedBackupPath(picked, `${cache}/BackupData`)).toBe(false);
    expect(
      isPickedBackupPath(
        'content://com.android.providers.downloads.documents/document/' +
          encodeURIComponent('raw:/storage/emulated/0/Download/backup.zip'),
        `${cache}/BackupData-source.zip`,
      ),
    ).toBe(false);
  });

  it('keeps a restore result when cleaning up afterwards fails', async () => {
    jest.mocked(NativeFile.unlink).mockRejectedValue(new Error('busy'));

    await expect(
      clearRestoreWorkingFilesAfterRestore('content://backup.zip'),
    ).resolves.toBeUndefined();
  });
});

describe('LAST_READ_PREFIX reconciliation during restoreData', () => {
  const NOVEL_PATH = 'became-the-patron-of-villains';
  const PLUGIN_ID = 'fenrir';
  const LAST_READ_KEY = `LAST_READ_PREFIX_${PLUGIN_ID}_${NOVEL_PATH}`;
  const CH231_PATH = 'became-the-patron-of-villains/231~~uuid';

  const makeBackupChapter = (
    id: number,
    novelId: number,
    readTime: string | null,
  ) => ({
    id,
    novelId,
    path: CH231_PATH,
    name: 'Chapter 231',
    releaseTime: '2025-10-29T20:59:44.000000Z',
    bookmark: false,
    unread: true,
    readTime,
    isDownloaded: false,
    updatedTime: null,
    chapterNumber: 231,
    page: '1',
    position: 230,
    progress: 22,
    scanlator: null,
    timeSpent: 226506,
  });

  const setupBackup = ({
    sections,
    readTime = '2026-12-09 21:36:08',
    settingsData,
    novels,
    pluginsList,
  }: {
    sections: BackupOptions;
    readTime?: string | null;
    settingsData?: Record<string, unknown>;
    novels?: {
      id: number;
      pluginId: string;
      path: string;
      name: string;
      chapters: ReturnType<typeof makeBackupChapter>[];
    }[];
    pluginsList?: unknown[];
  }) => {
    const backupNovels = novels ?? [
      {
        id: 1,
        pluginId: PLUGIN_ID,
        path: NOVEL_PATH,
        name: 'Raising Villains the Right Way',
        chapters: [makeBackupChapter(24788, 1, readTime)],
      },
    ];
    const manifest = JSON.stringify({
      appVersion: '2.1.5',
      formatVersion: 2,
      sections,
    });
    jest.mocked(NativeFile.exists).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) return true;
      if (path.endsWith('/NovelAndChapters')) return sections.library;
      if (path.endsWith('/Category.json')) return sections.library;
      if (path.endsWith('/Setting.json')) return settingsData !== undefined;
      if (path.endsWith('/Plugins.json')) return pluginsList !== undefined;
      return false;
    });
    jest.mocked(NativeFile.fileSize).mockResolvedValue(128);
    jest.mocked(NativeFile.readDir).mockResolvedValue(
      backupNovels.map(novel => ({
        name: `${novel.id}.json`,
        path: `/cache/NovelAndChapters/${novel.id}.json`,
        isDirectory: false,
      })),
    );
    jest.mocked(NativeFile.readFile).mockImplementation(async path => {
      if (path.endsWith('/Version.json')) return manifest;
      const novelMatch = backupNovels.find(novel =>
        path.endsWith(`/NovelAndChapters/${novel.id}.json`),
      );
      if (novelMatch) {
        return JSON.stringify(novelMatch);
      }
      if (path.endsWith('/Category.json')) return '[]';
      if (path.endsWith('/Setting.json')) return JSON.stringify(settingsData);
      if (path.endsWith('/Plugins.json') && pluginsList !== undefined) {
        return JSON.stringify(pluginsList);
      }
      throw new Error(`Unexpected readFile: ${path}`);
    });
    jest.mocked(_restoreNovelsAndChapters).mockResolvedValue(
      backupNovels.map(novel => ({
        mapping: {
          pluginId: novel.pluginId,
          backupNovelId: novel.id,
          restoredNovelId: novel.id,
          chapters: [],
        },
      })),
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(MMKVStorage.getString).mockReturnValue(undefined);
    jest.mocked(getAllNovels).mockResolvedValue([]);
    jest.mocked(getChapterByPath).mockResolvedValue(undefined);
    jest.mocked(getLastReadChapter).mockResolvedValue(undefined);
  });

  it('remaps LAST_READ_PREFIX_* from stale backup chapter IDs to restored SQLite rows on full restore', async () => {
    const staleEntry = makeBackupChapter(24788, 1, '2026-12-09 21:36:08');
    const restoredRow = makeBackupChapter(231, 1, '2026-12-09 21:36:08');
    setupBackup({
      sections: {
        library: true,
        settings: true,
        plugins: false,
        downloadedFiles: false,
      },
      settingsData: {
        THEME: 'dark',
        [LAST_READ_KEY]: JSON.stringify(staleEntry),
      },
    });
    jest.mocked(getChapterByPath).mockResolvedValueOnce(restoredRow);

    await restoreData('/cache');

    expect(getChapterByPath).toHaveBeenCalledWith(1, CH231_PATH);
    expect(MMKVStorage.set).toHaveBeenCalledWith('THEME', 'dark');
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      LAST_READ_KEY,
      JSON.stringify(restoredRow),
    );
    expect(MMKVStorage.set).not.toHaveBeenCalledWith(
      LAST_READ_KEY,
      JSON.stringify(staleEntry),
    );
  });

  it('falls back to SQLite getLastReadChapter when LAST_READ_PREFIX_* path is missing or corrupted', async () => {
    const corruptedEntry = {
      ...makeBackupChapter(24788, 1, '2026-12-09 21:36:08'),
      path: 'wrong-novel/511',
    };
    const fallbackRow = makeBackupChapter(231, 1, '2026-12-09 21:36:08');
    setupBackup({
      sections: {
        library: true,
        settings: true,
        plugins: false,
        downloadedFiles: false,
      },
      settingsData: {
        [LAST_READ_KEY]: JSON.stringify(corruptedEntry),
      },
    });
    jest.mocked(getChapterByPath).mockResolvedValueOnce(undefined);
    jest.mocked(getLastReadChapter).mockResolvedValueOnce(fallbackRow);

    await restoreData('/cache');

    expect(getChapterByPath).toHaveBeenCalledWith(1, 'wrong-novel/511');
    expect(getLastReadChapter).toHaveBeenCalledWith(1);
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      LAST_READ_KEY,
      JSON.stringify(fallbackRow),
    );
  });

  it('syncs LAST_READ_PREFIX_* from SQLite readTime on library-only restore and clears stale keys for unread novels', async () => {
    const restoredRow = makeBackupChapter(231, 1, '2026-12-09 21:36:08');
    setupBackup({
      sections: {
        library: true,
        settings: false,
        plugins: false,
        downloadedFiles: false,
      },
      readTime: '2026-12-09 21:36:08',
    });
    jest.mocked(getLastReadChapter).mockResolvedValueOnce(restoredRow);

    await restoreData('/cache');

    expect(getLastReadChapter).toHaveBeenCalledWith(1);
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      LAST_READ_KEY,
      JSON.stringify(restoredRow),
    );

    jest.clearAllMocks();
    setupBackup({
      sections: {
        library: true,
        settings: false,
        plugins: false,
        downloadedFiles: false,
      },
      readTime: null,
    });
    jest
      .mocked(MMKVStorage.getString)
      .mockImplementation(key =>
        key === LAST_READ_KEY
          ? JSON.stringify(makeBackupChapter(999, 1, null))
          : undefined,
      );

    await restoreData('/cache');

    expect(MMKVStorage.remove).toHaveBeenCalledWith(LAST_READ_KEY);
  });

  it('remaps LAST_READ_PREFIX_* against existing DB novels on settings-only restore and keeps unmapped novels', async () => {
    const staleEntry = makeBackupChapter(24788, 1, '2026-12-09 21:36:08');
    const existingRow = makeBackupChapter(231, 1, '2026-12-09 21:36:08');
    const unmappedKey = 'LAST_READ_PREFIX_other_missing-novel';
    const unmappedRaw = JSON.stringify({
      id: 99,
      novelId: 5,
      path: 'p',
      name: 'Ch 1',
    });
    setupBackup({
      sections: {
        library: false,
        settings: true,
        plugins: false,
        downloadedFiles: false,
      },
      settingsData: {
        [LAST_READ_KEY]: JSON.stringify(staleEntry),
        [unmappedKey]: unmappedRaw,
      },
    });
    jest.mocked(getAllNovels).mockResolvedValueOnce([
      {
        id: 1,
        pluginId: PLUGIN_ID,
        path: NOVEL_PATH,
        name: 'Raising Villains the Right Way',
      },
    ]);
    jest.mocked(getChapterByPath).mockResolvedValueOnce(existingRow);

    await restoreData('/cache');

    expect(getChapterByPath).toHaveBeenCalledWith(1, CH231_PATH);
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      LAST_READ_KEY,
      JSON.stringify(existingRow),
    );
    expect(MMKVStorage.set).toHaveBeenCalledWith(unmappedKey, unmappedRaw);
  });

  it('keeps restoring other novels, plugins, and downloaded mappings when reconciling one novel fails', async () => {
    const novel2Path = 'second-novel';
    const lastReadKey2 = `LAST_READ_PREFIX_${PLUGIN_ID}_${novel2Path}`;
    const ch2Path = `${novel2Path}/12`;
    const staleEntry1 = makeBackupChapter(24788, 1, '2026-12-09 21:36:08');
    const staleEntry2 = {
      ...makeBackupChapter(24789, 2, '2026-12-09 22:00:00'),
      path: ch2Path,
    };
    const restoredRow2 = {
      ...makeBackupChapter(502, 2, '2026-12-09 22:00:00'),
      path: ch2Path,
    };
    const pluginsList = [
      {
        id: PLUGIN_ID,
        name: 'Fenrir',
        site: 'https://example.com',
        version: '1.0.0',
        icon: '',
        lang: 'en',
        url: '',
      },
    ];
    setupBackup({
      sections: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: false,
      },
      novels: [
        {
          id: 1,
          pluginId: PLUGIN_ID,
          path: NOVEL_PATH,
          name: 'First Novel',
          chapters: [staleEntry1],
        },
        {
          id: 2,
          pluginId: PLUGIN_ID,
          path: novel2Path,
          name: 'Second Novel',
          chapters: [staleEntry2],
        },
      ],
      settingsData: {
        [LAST_READ_KEY]: JSON.stringify(staleEntry1),
        [lastReadKey2]: JSON.stringify(staleEntry2),
      },
      pluginsList,
    });
    jest
      .mocked(getChapterByPath)
      .mockRejectedValueOnce(new Error('sqlite busy'))
      .mockResolvedValueOnce(restoredRow2);

    const result = await restoreData('/cache');

    expect(result.novelCount).toBe(2);
    expect(result.novelMappings).toHaveLength(2);
    expect(result.failedSectionCount).toBe(1);
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      lastReadKey2,
      JSON.stringify(restoredRow2),
    );
    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'INSTALL_PLUGINS',
      JSON.stringify(pluginsList),
    );
  });

  it('records a warning without aborting restore when getAllNovels fails during settings-only lastRead reconciliation', async () => {
    const staleEntry = makeBackupChapter(24788, 1, '2026-12-09 21:36:08');
    setupBackup({
      sections: {
        library: false,
        settings: true,
        plugins: false,
        downloadedFiles: false,
      },
      settingsData: {
        [LAST_READ_KEY]: JSON.stringify(staleEntry),
      },
    });
    jest
      .mocked(getAllNovels)
      .mockRejectedValueOnce(new Error('db read failed'));

    const result = await restoreData('/cache');

    expect(result.settingsRestored).toBe(true);
    expect(result.failedSectionCount).toBe(1);
  });
});
