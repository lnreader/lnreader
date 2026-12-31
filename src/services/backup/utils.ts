import { SELF_HOST_BACKUP } from '@hooks/persisted/useSelfHost';
import { WEBDAV_BACKUP_CONFIG } from '@hooks/persisted/useWebDavBackup';
import { S3_BACKUP_CONFIG } from '@hooks/persisted/useS3Backup';
import {
  OLD_TRACKED_NOVEL_PREFIX,
  TRACKED_NOVEL_MIGRATION,
} from '@hooks/persisted/migrations/trackerMigration';
import { LAST_UPDATE_TIME } from '@hooks/persisted/useUpdates';
import { MMKVStorage, setMMKVValuesQuietly } from '@utils/mmkv/mmkv';
import { version } from '../../../package.json';
import {
  _restoreNovelsAndChapters,
  getAllNovels,
  type RestoreNovelResult,
} from '@database/queries/NovelQueries';
import {
  getAllNovelChapters,
  getChapterByPath,
  getLastReadChapter,
} from '@database/queries/ChapterQueries';
import { keyContract } from '@hooks/persisted/useNovel/store-helper/keyContract';
import { LAST_READ_PREFIX } from '@hooks/persisted/useNovel/types';
import {
  _restoreCategory,
  getAllNovelCategories,
  getCategoriesFromDb,
} from '@database/queries/CategoryQueries';
import {
  _restoreRepository,
  getRepositoriesFromDb,
} from '@database/queries/RepositoryQueries';
import {
  BackupCategory,
  BackupNovel,
  type RestoredNovelMapping,
} from '@database/types';
import {
  BackupEntryName,
  type BackupManifest,
  type ResolvedBackupManifest,
} from './types';
import { NOVEL_STORAGE, ROOT_STORAGE } from '@utils/Storages';
import { BACKGROUND_TASKS_STORE_KEY } from '@services/backgroundTasks/constants';
import type { TaskProgressUpdater } from '@services/backgroundTasks/contracts';
import NativeFile from '@modules/native-file';
import NativeZipArchive from '@modules/native-zip-archive';
import type { RestoredNovelFile } from '@modules/native-backup-restore';
import { getString } from '@i18n/translations';
import type { RestoreResult } from './restoreResult';
import type { BackupResult } from './backupResult';
import {
  DEFAULT_BACKUP_OPTIONS,
  resolveBackupOptions,
  type BackupOptions,
} from './options';
import { INSTALLED_PLUGINS_KEY } from '@plugins/pluginManager';
import type { PluginItem } from '@plugins/types';
import { createFolderBackupSource, type BackupSource } from './backupSource';
import { openNativeNovelRestore } from './nativeNovelRestore';

const APP_STORAGE_URI = 'file://' + ROOT_STORAGE;

// Restored novels are written in groups so each transaction commit (and the
// live queries it wakes) covers many novels instead of one.
const RESTORE_BATCH_MAX_NOVELS = 200;
const RESTORE_BATCH_MAX_CHAPTERS = 20000;
// Cover copies run on native threads, so a few can overlap.
const RESTORE_COVER_CONCURRENCY = 8;
// Novel files are read and parsed ahead of the database writes, which spend
// most of their time waiting on SQLite. The bounds cap what is held in memory.
// Sizes are the characters of the novel files, so the caps hold whatever the
// files contain, including files without a chapter list.
const RESTORE_BATCH_MAX_BYTES = 32 * 1024 * 1024;
const RESTORE_READ_CONCURRENCY = 4;
const RESTORE_READ_AHEAD_MAX_NOVELS = RESTORE_BATCH_MAX_NOVELS;
const RESTORE_READ_AHEAD_MAX_BYTES = 16 * 1024 * 1024;
const SUPPORTED_BACKUP_FORMAT_VERSION = 2;
// Same limit as NativeZipArchive.readEntry. A real manifest is a few hundred
// bytes; anything larger is not a backup this app made.
const MAX_BACKUP_MANIFEST_BYTES = 1024 * 1024;

type PendingRestoreNovel = {
  backupNovel: BackupNovel;
  hasStoredCover: boolean;
};

type RestoredBackupNovel = {
  mapping: RestoredNovelMapping;
  novelPath: string;
  hasReadTime: boolean;
  hasStoredCover: boolean;
};

// `parsed` tells whether the file got far enough to name its plugin.
type LoadedRestoreNovel = {
  parsed: boolean;
  pluginId?: string;
  pending?: PendingRestoreNovel;
  size: number;
};

/**
 * Loads `items` ahead of the consumer and hands them out in their original
 * order. `load` must not reject.
 */
const createReadAhead = <T, R>(
  items: T[],
  load: (item: T) => Promise<R>,
  weigh: (result: R) => number,
) => {
  const results: (Promise<R> | undefined)[] = [];
  let started = 0;
  let consumed = 0;
  let inFlight = 0;
  let bufferedWeight = 0;
  let stopped = false;

  const start = () => {
    inFlight++;
    const index = started++;
    results[index] = load(items[index]).then(result => {
      inFlight--;
      bufferedWeight += weigh(result);
      pump();
      return result;
    });
  };
  const pump = () => {
    while (
      !stopped &&
      started < items.length &&
      inFlight < RESTORE_READ_CONCURRENCY &&
      started - consumed < RESTORE_READ_AHEAD_MAX_NOVELS &&
      bufferedWeight < RESTORE_READ_AHEAD_MAX_BYTES
    ) {
      start();
    }
  };

  return {
    next: async (): Promise<R> => {
      pump();
      if (started === consumed) {
        start();
      }
      const result = await results[consumed]!;
      results[consumed++] = undefined;
      bufferedWeight -= weigh(result);
      pump();
      return result;
    },
    stop: () => {
      stopped = true;
    },
  };
};

const toRestoredBackupNovel = ({
  pluginId,
  path,
  backupNovelId,
  restoredNovelId,
  hasStoredCover,
  hasReadTime,
  backupChapterIds,
  restoredChapterIds,
}: RestoredNovelFile): RestoredBackupNovel | undefined => {
  if (pluginId === null || path === null || restoredNovelId === null) {
    return undefined;
  }
  return {
    mapping: {
      pluginId,
      backupNovelId: backupNovelId as number,
      restoredNovelId,
      chapters: (backupChapterIds ?? []).map((backupChapterId, index) => ({
        backupChapterId,
        restoredChapterId: restoredChapterIds![index],
      })),
    },
    novelPath: path,
    hasReadTime,
    hasStoredCover,
  };
};

const isBackupNovel = (value: unknown): value is BackupNovel => {
  const novel = value as Partial<BackupNovel> | null;
  return (
    typeof novel === 'object' &&
    novel !== null &&
    typeof novel.pluginId === 'string' &&
    typeof novel.path === 'string' &&
    Array.isArray(novel.chapters)
  );
};

const stripUriSuffix = (uri: string) => uri.split(/[?#]/, 1)[0];

const parentDirectory = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf('/')));

const parsePluginList = (value: unknown): PluginItem[] => {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid installed plugin registry');
  }
  return parsed as PluginItem[];
};

const parseLastReadPath = (raw: string): string | undefined => {
  try {
    const parsed = JSON.parse(raw) as { path?: unknown } | null;
    return typeof parsed?.path === 'string' ? parsed.path : undefined;
  } catch {
    return undefined;
  }
};

const resolveRestoredLastRead = async (
  novelId: number,
  raw: string | undefined,
  allowHistoryFallback: boolean,
) => {
  const path = raw !== undefined ? parseLastReadPath(raw) : undefined;
  const matched = path ? await getChapterByPath(novelId, path) : undefined;
  if (matched) {
    return matched;
  }
  return allowHistoryFallback ? getLastReadChapter(novelId) : undefined;
};

const syncLastReadKey = (
  key: string,
  resolved: Awaited<ReturnType<typeof resolveRestoredLastRead>>,
  forceRemove = false,
) => {
  if (resolved) {
    MMKVStorage.set(key, JSON.stringify(resolved));
  } else if (forceRemove || MMKVStorage.getString(key) !== undefined) {
    MMKVStorage.remove(key);
  }
};

/**
 * Reconciles MMKV `LAST_READ_PREFIX_*` entries with SQLite chapter IDs after a
 * backup restore so stale backup IDs (or pre-existing MMKV entries on
 * library-only restores) never collide with reassigned autoincrement IDs.
 */
const reconcileRestoredLastRead = async ({
  restoredNovelsByLastReadKey,
  lastReadFromSettings,
}: {
  restoredNovelsByLastReadKey: Map<
    string,
    { restoredNovelId: number; hasReadTime: boolean }
  >;
  lastReadFromSettings: Map<string, string>;
}): Promise<{ hasFailures: boolean }> => {
  let hasFailures = false;

  for (const [lastReadKey, entry] of restoredNovelsByLastReadKey) {
    const raw = lastReadFromSettings.get(lastReadKey);
    lastReadFromSettings.delete(lastReadKey);
    try {
      if (raw === undefined && !entry.hasReadTime) {
        syncLastReadKey(lastReadKey, undefined);
        continue;
      }
      const resolved = await resolveRestoredLastRead(
        entry.restoredNovelId,
        raw,
        entry.hasReadTime,
      );
      syncLastReadKey(lastReadKey, resolved, raw !== undefined);
    } catch {
      hasFailures = true;
    }
  }

  if (lastReadFromSettings.size === 0) {
    return { hasFailures };
  }

  let existingNovelsByLastReadKey: Map<string, number>;
  try {
    existingNovelsByLastReadKey = new Map(
      (await getAllNovels()).map(novel => [
        keyContract.lastRead({
          pluginId: novel.pluginId,
          novelPath: novel.path,
        }),
        novel.id,
      ]),
    );
  } catch {
    return { hasFailures: true };
  }

  for (const [lastReadKey, raw] of lastReadFromSettings) {
    try {
      const existingNovelId = existingNovelsByLastReadKey.get(lastReadKey);
      if (existingNovelId === undefined) {
        MMKVStorage.set(lastReadKey, raw);
        continue;
      }
      const resolved = await resolveRestoredLastRead(
        existingNovelId,
        raw,
        true,
      );
      syncLastReadKey(lastReadKey, resolved, true);
    } catch {
      hasFailures = true;
    }
  }

  return { hasFailures };
};

export const CACHE_DIR_PATH =
  NativeFile.ExternalCachesDirectoryPath + '/BackupData';

export const clearBackupCache = async (cacheDirPath = CACHE_DIR_PATH) => {
  if (await NativeFile.exists(cacheDirPath)) {
    await NativeFile.unlink(cacheDirPath);
  }
};

/** Where a local restore copies a backup it cannot read in place. */
export const RESTORE_SOURCE_COPY_PATH = CACHE_DIR_PATH + '-source.zip';

const decodeUri = (uri: string) => {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
};

/**
 * Whether the picked backup is `path` or lies inside it. Storage provider
 * document ids end with the file's path below the storage root, so a content
 * URI is matched on that part of the path.
 */
export const isPickedBackupPath = (sourceUri: string, path: string) => {
  const picked = decodeUri(sourceUri).replace(/^file:\/\//, '');
  if (picked === path || picked.startsWith(path + '/')) {
    return true;
  }
  const storageRelative = path.slice(path.indexOf('/Android/') + 1);
  return (
    path.includes('/Android/') &&
    (picked.endsWith(storageRelative) || picked.includes(storageRelative + '/'))
  );
};

/**
 * Deletes a restore's working files: the unpacked backup and the local copy
 * of the picked archive, including ones an earlier restore left behind. Only
 * those two paths in the app's cache are touched, and never the picked backup.
 */
export const clearRestoreWorkingFiles = async (sourceUri?: string) => {
  for (const path of [CACHE_DIR_PATH, RESTORE_SOURCE_COPY_PATH]) {
    if (sourceUri && isPickedBackupPath(sourceUri, path)) {
      continue;
    }
    if (await NativeFile.exists(path)) {
      await NativeFile.unlink(path);
    }
  }
};

/** Cleanup after a restore ends; never turns the restore's outcome into an error. */
export const clearRestoreWorkingFilesAfterRestore = async (
  sourceUri?: string,
) => {
  try {
    await clearRestoreWorkingFiles(sourceUri);
  } catch {
    // Retried at the start of the next restore.
  }
};

const EXCLUDED_BACKUP_MMKV_KEYS = new Set([
  BACKGROUND_TASKS_STORE_KEY,
  OLD_TRACKED_NOVEL_PREFIX,
  SELF_HOST_BACKUP,
  WEBDAV_BACKUP_CONFIG,
  S3_BACKUP_CONFIG,
  LAST_UPDATE_TIME,
  INSTALLED_PLUGINS_KEY,
]);

const backupMMKVData = () => {
  const keys = MMKVStorage.getAllKeys().filter(
    key => !EXCLUDED_BACKUP_MMKV_KEYS.has(key),
  );
  const data = {} as any;
  for (const key of keys) {
    let value: number | string | boolean | undefined =
      MMKVStorage.getString(key);
    if (!value) {
      value = MMKVStorage.getBoolean(key);
    }
    if (key && value) {
      data[key] = value;
    }
  }
  return data;
};

const restoreMMKVData = (data: any) => {
  // The app keeps one of these flags for every novel ever opened, and only an
  // open novel's page reads them.
  const perNovelFlags: Record<string, string | boolean | number> = {};
  for (const key of Object.keys(data)) {
    if (key.startsWith(`${TRACKED_NOVEL_MIGRATION}_`)) {
      perNovelFlags[key] = data[key];
      delete data[key];
    }
  }
  setMMKVValuesQuietly(perNovelFlags);

  for (const key in data) {
    if (
      !Object.prototype.hasOwnProperty.call(data, key) ||
      EXCLUDED_BACKUP_MMKV_KEYS.has(key)
    ) {
      continue;
    }
    MMKVStorage.set(key, data[key]);
  }
};

export const prepareBackupData = async (
  cacheDirPath: string,
  requestedOptions?: BackupOptions,
): Promise<BackupResult> => {
  const options = resolveBackupOptions(requestedOptions);
  const novelDirPath = cacheDirPath + '/' + BackupEntryName.NOVEL_AND_CHAPTERS;
  const coversDirPath = cacheDirPath + '/' + BackupEntryName.COVERS;
  let failedNovelCount = 0;
  let failedSectionCount = 0;

  await clearBackupCache(cacheDirPath);
  await NativeFile.mkdir(cacheDirPath);

  // version
  const manifest: BackupManifest = {
    appVersion: version,
    formatVersion: 2,
    sections: options,
  };
  await NativeFile.writeFile(
    cacheDirPath + '/' + BackupEntryName.VERSION,
    JSON.stringify(manifest),
  );

  // novels
  if (options.library) {
    await NativeFile.mkdir(novelDirPath);
    await NativeFile.mkdir(coversDirPath);
    await getAllNovels().then(async novels => {
      for (const novel of novels) {
        try {
          const chapters = await getAllNovelChapters(novel.id);
          const backedUpChapters = options.downloadedFiles
            ? chapters
            : chapters.map(chapter => ({
                ...chapter,
                isDownloaded: false,
              }));
          let cover = novel.cover;
          if (cover?.startsWith(APP_STORAGE_URI)) {
            try {
              await NativeFile.copyFile(
                stripUriSuffix(cover),
                coversDirPath + '/' + novel.id,
              );
              cover = cover.replace(APP_STORAGE_URI, '');
            } catch {
              cover = options.downloadedFiles
                ? cover.replace(APP_STORAGE_URI, '')
                : null;
            }
          }
          await NativeFile.writeFile(
            novelDirPath + '/' + novel.id + '.json',
            JSON.stringify({
              chapters: backedUpChapters,
              ...novel,
              cover,
            }),
          );
        } catch {
          failedNovelCount++;
        }
      }
    });

    // categories
    try {
      const categories = await getCategoriesFromDb();
      const novelCategories = await getAllNovelCategories();
      await NativeFile.writeFile(
        cacheDirPath + '/' + BackupEntryName.CATEGORY,
        JSON.stringify(
          categories.map(category => {
            return {
              ...category,
              novelIds: novelCategories
                .filter(nc => nc.categoryId === category.id)
                .map(nc => nc.novelId),
              pinnedNovelIds: novelCategories
                .filter(nc => nc.categoryId === category.id && nc.pinned)
                .map(nc => nc.novelId),
            };
          }),
        ),
      );
    } catch {
      failedSectionCount++;
    }
  }

  // settings
  if (options.settings) {
    try {
      await NativeFile.writeFile(
        cacheDirPath + '/' + BackupEntryName.SETTING,
        JSON.stringify(backupMMKVData()),
      );
    } catch {
      failedSectionCount++;
    }
  }

  // installed plugin registry & repositories
  if (options.plugins) {
    try {
      await NativeFile.writeFile(
        cacheDirPath + '/' + BackupEntryName.PLUGIN_METADATA,
        MMKVStorage.getString(INSTALLED_PLUGINS_KEY) ?? '[]',
      );
    } catch {
      failedSectionCount++;
    }
    try {
      const repositories = await getRepositoriesFromDb();
      await NativeFile.writeFile(
        cacheDirPath + '/' + BackupEntryName.REPOSITORY,
        JSON.stringify(
          repositories.map(repo => ({
            url: repo.url,
            enabled: repo.enabled,
          })),
        ),
      );
    } catch {
      failedSectionCount++;
    }
  }

  return {
    failedNovelCount,
    failedSectionCount,
  };
};

const LEGACY_MANIFEST: ResolvedBackupManifest = {
  formatVersion: 1,
  sections: DEFAULT_BACKUP_OPTIONS,
};

// Throws for a backup made in a format newer than this app reads. Anything
// else that is not a v2 manifest is a legacy backup.
const parseBackupManifest = (fileContent: string): ResolvedBackupManifest => {
  let data: (Partial<BackupManifest> & { version?: string }) | null;
  try {
    data = JSON.parse(fileContent);
  } catch {
    return LEGACY_MANIFEST;
  }
  if (!data || typeof data !== 'object') {
    return LEGACY_MANIFEST;
  }
  if (
    typeof data.formatVersion === 'number' &&
    data.formatVersion > SUPPORTED_BACKUP_FORMAT_VERSION
  ) {
    throw new Error(getString('backupScreen.unsupportedBackupFormat'));
  }
  try {
    if (data.formatVersion === 2 && data.sections) {
      return {
        appVersion: data.appVersion ?? data.version ?? '',
        formatVersion: 2,
        sections: resolveBackupOptions(data.sections),
      };
    }
    return {
      appVersion: data.version,
      formatVersion: 1,
      sections: DEFAULT_BACKUP_OPTIONS,
    };
  } catch {
    return LEGACY_MANIFEST;
  }
};

const getBackupManifest = async (
  source: BackupSource,
): Promise<ResolvedBackupManifest> => {
  const manifestPath = BackupEntryName.VERSION;
  let size: number;
  try {
    size = await source.fileSize(manifestPath);
  } catch {
    return LEGACY_MANIFEST;
  }
  if (size > MAX_BACKUP_MANIFEST_BYTES) {
    throw new Error(getString('backupScreen.unsupportedBackupFormat'));
  }
  let fileContent: string;
  try {
    fileContent = await source.readFile(manifestPath);
  } catch {
    return LEGACY_MANIFEST;
  }
  return parseBackupManifest(fileContent);
};

/**
 * Reads the manifest straight out of a backup archive, before it is copied or
 * extracted, and throws if its format is not supported. A backup whose
 * manifest cannot be read here is left to the check in `restoreData`.
 */
export const assertSupportedBackupArchive = async (archivePath: string) => {
  let fileContent: string | null;
  try {
    fileContent = await NativeZipArchive.readEntry(
      archivePath,
      BackupEntryName.VERSION,
    );
  } catch (error) {
    if ((error as { code?: string })?.code === 'ENTRY_TOO_LARGE') {
      throw new Error(getString('backupScreen.unsupportedBackupFormat'));
    }
    return;
  }
  if (fileContent) {
    parseBackupManifest(fileContent);
  }
};

const updateRestoreProgress = (
  setMeta: TaskProgressUpdater | undefined,
  progressText: string,
) => {
  setMeta?.(meta => ({
    ...meta,
    progressText,
  }));
};

/**
 * Restores the library, categories, settings and plugin registry from a
 * backup, given as a folder it was unpacked into or as a source to read.
 */
export const restoreData = async (
  backup: string | BackupSource,
  setMeta?: TaskProgressUpdater,
): Promise<RestoreResult> => {
  const source =
    typeof backup === 'string' ? createFolderBackupSource(backup) : backup;
  const manifest = await getBackupManifest(source);
  const novelDirPath = BackupEntryName.NOVEL_AND_CHAPTERS;
  const coversDirPath = BackupEntryName.COVERS;
  const pluginIds = new Set<string>();
  const novelIdMap = new Map<number, number>();
  const novelMappings: RestoredNovelMapping[] = [];
  const lastReadKeyPrefix = `${LAST_READ_PREFIX}_`;
  const restoredNovelsByLastReadKey = new Map<
    string,
    { restoredNovelId: number; hasReadTime: boolean }
  >();
  const lastReadFromSettings = new Map<string, string>();
  const installedPluginsBeforeRestore = (() => {
    try {
      return parsePluginList(
        MMKVStorage.getString(INSTALLED_PLUGINS_KEY) ?? '[]',
      );
    } catch {
      return [];
    }
  })();
  let pluginsFromSettings: PluginItem[] = [];

  // version
  // nothing to do

  // novels
  if (manifest.sections.library) {
    updateRestoreProgress(setMeta, getString('backupScreen.restoringNovels'));
  }
  let novelCount = 0;
  let failedCount = 0;
  let failedSectionCount = 0;

  if (!manifest.sections.library) {
    // Intentionally omitted from this backup.
  } else if (!(await source.exists(novelDirPath))) {
    failedSectionCount++;
  } else {
    try {
      const items = (await source.readDir(novelDirPath)).filter(
        item => !item.isDirectory,
      );
      // Chapter ids are only looked up when downloaded chapter files will be
      // moved to them afterwards.
      const withChapterMappings =
        manifest.formatVersion === 1 || manifest.sections.downloadedFiles;
      let pendingNovels: PendingRestoreNovel[] = [];
      let pendingChapterCount = 0;
      let pendingSize = 0;

      const nativeRestore = await openNativeNovelRestore(
        source,
        items.map(item => `${novelDirPath}/${item.name}`),
        withChapterMappings,
      );

      let coverCopies = Promise.resolve();

      // Records novels once they are in the database and copies their covers.
      const finishRestoredNovels = (restoredNovels: RestoredBackupNovel[]) => {
        for (const { mapping, novelPath, hasReadTime } of restoredNovels) {
          novelMappings.push(mapping);
          novelIdMap.set(mapping.backupNovelId, mapping.restoredNovelId);
          const lastReadKey = keyContract.lastRead({
            pluginId: mapping.pluginId,
            novelPath,
          });
          const existingEntry = restoredNovelsByLastReadKey.get(lastReadKey);
          restoredNovelsByLastReadKey.set(lastReadKey, {
            restoredNovelId: mapping.restoredNovelId,
            hasReadTime: (existingEntry?.hasReadTime ?? false) || hasReadTime,
          });
        }

        const coverPaths = ({
          mapping: { pluginId, backupNovelId, restoredNovelId },
        }: RestoredBackupNovel) => ({
          path: `${coversDirPath}/${backupNovelId}`,
          destination: `${NOVEL_STORAGE}/${pluginId}/${restoredNovelId}/cover.png`,
        });
        if (nativeRestore) {
          const covers = restoredNovels
            .filter(({ hasStoredCover }) => hasStoredCover)
            .map(coverPaths);
          const previousCovers = coverCopies;
          coverCopies = (async () => {
            await previousCovers;
            const failedCovers = covers.length
              ? await nativeRestore
                  .takeCovers(covers)
                  .catch(() => covers.length)
              : 0;
            novelCount += restoredNovels.length - failedCovers;
            failedCount += failedCovers;
          })();
          return;
        }

        const restoreCover = async (restored: RestoredBackupNovel) => {
          try {
            if (restored.hasStoredCover) {
              const { path, destination } = coverPaths(restored);
              if (await source.exists(path)) {
                await NativeFile.mkdir(parentDirectory(destination));
                await source.takeFile(path, destination);
              }
            }
            novelCount++;
          } catch {
            failedCount++;
          }
        };
        // Backup novels that share a path and plugin restore into one novel
        // and one cover file. Their copies run one after another in backup
        // order, as the sequential restore did, so the last cover that exists
        // in the backup wins and no two copies write the same destination at
        // once. Different novels copy concurrently.
        const coverGroups = new Map<number, RestoredBackupNovel[]>();
        for (const restored of restoredNovels) {
          const id = restored.mapping.restoredNovelId;
          const group = coverGroups.get(id);
          if (group) {
            group.push(restored);
          } else {
            coverGroups.set(id, [restored]);
          }
        }
        const coverJobs = [...coverGroups.values()];
        const restoreCoverGroup = async (group: RestoredBackupNovel[]) => {
          for (const restored of group) {
            await restoreCover(restored);
          }
        };
        // Covers copy while the next batch is written. Each batch's copies
        // start after the previous batch's, so the concurrency limit holds
        // and a cover is never written by two batches at once.
        const previousCoverCopies = coverCopies;
        coverCopies = (async () => {
          await previousCoverCopies;
          for (
            let start = 0;
            start < coverJobs.length;
            start += RESTORE_COVER_CONCURRENCY
          ) {
            await Promise.all(
              coverJobs
                .slice(start, start + RESTORE_COVER_CONCURRENCY)
                .map(restoreCoverGroup),
            );
          }
        })();
      };

      const restorePendingNovels = async () => {
        const batch = pendingNovels;
        pendingNovels = [];
        pendingChapterCount = 0;
        pendingSize = 0;
        let results: RestoreNovelResult[];
        try {
          results = await _restoreNovelsAndChapters(
            batch.map(({ backupNovel }) => backupNovel),
            { withChapterMappings },
          );
        } catch {
          failedCount += batch.length;
          return;
        }

        const restoredNovels: RestoredBackupNovel[] = [];
        for (const [
          index,
          { backupNovel, hasStoredCover },
        ] of batch.entries()) {
          const { mapping } = results[index];
          if (!mapping) {
            failedCount++;
            continue;
          }
          restoredNovels.push({
            mapping,
            novelPath: backupNovel.path,
            hasReadTime: backupNovel.chapters.some(
              ch => ch.readTime !== null && ch.readTime !== undefined,
            ),
            hasStoredCover,
          });
        }
        finishRestoredNovels(restoredNovels);
      };

      let reportedCount = -1;
      const reportProgress = (completed: number) => {
        if (completed === reportedCount) {
          return;
        }
        reportedCount = completed;
        updateRestoreProgress(
          setMeta,
          getString('backupScreen.restoringNovelsProgress', {
            current: completed,
            total: items.length,
          }),
        );
      };

      const loadNovel = async (item: {
        name: string;
      }): Promise<LoadedRestoreNovel> => {
        const loaded: LoadedRestoreNovel = { parsed: false, size: 0 };
        try {
          const fileContent = await source.readFile(
            `${novelDirPath}/${item.name}`,
          );
          const backupNovel = JSON.parse(fileContent) as BackupNovel;
          if (!isBackupNovel(backupNovel)) {
            throw new Error('Invalid novel backup file');
          }
          loaded.pluginId = backupNovel.pluginId;
          loaded.parsed = true;
          loaded.size = fileContent.length;

          const hasStoredCover = Boolean(
            backupNovel.cover && !backupNovel.cover.startsWith('http'),
          );
          if (hasStoredCover) {
            backupNovel.cover = APP_STORAGE_URI + backupNovel.cover;
          }
          loaded.pending = { backupNovel, hasStoredCover };
        } catch {
          // Counted as a failed novel by the consumer.
        }
        return loaded;
      };
      if (nativeRestore) {
        let completed = 0;
        try {
          if (items.length > 0) {
            reportProgress(0);
          }
          for (;;) {
            let files: RestoredNovelFile[];
            try {
              files = await nativeRestore.next();
            } catch {
              failedCount += items.length - completed;
              break;
            }
            if (files.length === 0) {
              break;
            }
            completed += files.length;
            const restoredNovels: RestoredBackupNovel[] = [];
            for (const file of files) {
              if (file.pluginId !== null) {
                pluginIds.add(file.pluginId);
              }
              const restored = toRestoredBackupNovel(file);
              if (restored) {
                restoredNovels.push(restored);
              } else {
                failedCount++;
              }
            }
            finishRestoredNovels(restoredNovels);
            reportProgress(completed);
          }
        } finally {
          await coverCopies;
          await nativeRestore.close();
        }
      } else {
        if (items.length > 0) {
          reportProgress(0);
        }
        const readAhead = createReadAhead(
          items,
          loadNovel,
          loaded => loaded.size,
        );
        try {
          for (let index = 0; index < items.length; index++) {
            const { parsed, pluginId, pending, size } = await readAhead.next();
            if (parsed) {
              pluginIds.add(pluginId as string);
            }
            if (pending) {
              pendingNovels.push(pending);
              pendingChapterCount += pending.backupNovel.chapters.length;
              pendingSize += size;
            } else {
              failedCount++;
            }
            if (
              pendingNovels.length >= RESTORE_BATCH_MAX_NOVELS ||
              pendingChapterCount >= RESTORE_BATCH_MAX_CHAPTERS ||
              pendingSize >= RESTORE_BATCH_MAX_BYTES
            ) {
              await restorePendingNovels();
              reportProgress(index + 1);
            }
          }
          await restorePendingNovels();
        } finally {
          readAhead.stop();
          await coverCopies;
        }
      }
      if (items.length > 0) {
        reportProgress(items.length);
      }
    } catch {
      failedSectionCount++;
    }
  }

  // categories
  if (manifest.sections.library) {
    updateRestoreProgress(
      setMeta,
      getString('backupScreen.restoringCategories'),
    );
  }
  const categoryFilePath = BackupEntryName.CATEGORY;
  let categoryCount = 0;
  let failedCategoryCount = 0;

  if (!manifest.sections.library) {
    // Intentionally omitted from this backup.
  } else if (!(await source.exists(categoryFilePath))) {
    failedSectionCount++;
  } else {
    try {
      const fileContent = await source.readFile(categoryFilePath);
      const categories: BackupCategory[] = JSON.parse(fileContent);

      for (const [index, category] of categories.entries()) {
        updateRestoreProgress(
          setMeta,
          getString('backupScreen.restoringCategoriesProgress', {
            current: index + 1,
            total: categories.length,
          }),
        );
        try {
          await _restoreCategory(
            {
              ...category,
              novelIds: category.novelIds.filter(novelId =>
                novelIdMap.has(novelId),
              ),
              pinnedNovelIds: (category.pinnedNovelIds ?? []).filter(novelId =>
                novelIdMap.has(novelId),
              ),
            },
            novelIdMap,
          );
          categoryCount++;
        } catch {
          failedCategoryCount++;
        }
      }
    } catch {
      failedSectionCount++;
    }
  }

  // settings
  if (manifest.sections.settings) {
    updateRestoreProgress(setMeta, getString('backupScreen.restoringSettings'));
  }
  const settingsFilePath = BackupEntryName.SETTING;
  let settingsRestored = !manifest.sections.settings;

  if (!manifest.sections.settings) {
    // Intentionally omitted from this backup.
  } else if (!(await source.exists(settingsFilePath))) {
    // Reported as a settings warning in the completion summary.
  } else {
    try {
      const fileContent = await source.readFile(settingsFilePath);
      const settingsData = JSON.parse(fileContent);
      if (INSTALLED_PLUGINS_KEY in settingsData) {
        pluginsFromSettings = parsePluginList(
          settingsData[INSTALLED_PLUGINS_KEY],
        );
        delete settingsData[INSTALLED_PLUGINS_KEY];
      }
      for (const key of Object.keys(settingsData)) {
        if (key.startsWith(lastReadKeyPrefix)) {
          if (typeof settingsData[key] === 'string') {
            lastReadFromSettings.set(key, settingsData[key]);
          }
          delete settingsData[key];
        }
      }
      restoreMMKVData(settingsData);
      settingsRestored = true;
    } catch {
      // Included in the completion warning below.
    }
  }

  const { hasFailures: lastReadReconcileFailed } =
    await reconcileRestoredLastRead({
      restoredNovelsByLastReadKey,
      lastReadFromSettings,
    });
  if (lastReadReconcileFailed) {
    failedSectionCount++;
  }

  // installed plugin registry
  if (manifest.sections.plugins) {
    let restoredPlugins = pluginsFromSettings;
    if (manifest.formatVersion === 2) {
      const pluginMetadataPath = BackupEntryName.PLUGIN_METADATA;
      if (!(await source.exists(pluginMetadataPath))) {
        failedSectionCount++;
      } else {
        try {
          restoredPlugins = parsePluginList(
            await source.readFile(pluginMetadataPath),
          );
        } catch {
          failedSectionCount++;
        }
      }
    }
    const mergedPlugins = [
      ...new Map(
        [...installedPluginsBeforeRestore, ...restoredPlugins].map(plugin => [
          plugin.id,
          plugin,
        ]),
      ).values(),
    ];
    MMKVStorage.set(INSTALLED_PLUGINS_KEY, JSON.stringify(mergedPlugins));

    if (manifest.formatVersion === 2) {
      const repositoryPath = BackupEntryName.REPOSITORY;
      if (await source.exists(repositoryPath)) {
        try {
          const repositories = JSON.parse(
            await source.readFile(repositoryPath),
          );
          if (Array.isArray(repositories)) {
            for (const repo of repositories) {
              if (
                repo &&
                typeof repo.url === 'string' &&
                repo.url.trim().length > 0
              ) {
                await _restoreRepository({
                  url: repo.url,
                  enabled:
                    typeof repo.enabled === 'boolean' ? repo.enabled : true,
                });
              }
            }
          } else {
            failedSectionCount++;
          }
        } catch {
          failedSectionCount++;
        }
      }
    }
  }

  return {
    novelCount,
    failedNovelCount: failedCount,
    categoryCount,
    failedCategoryCount,
    settingsRestored,
    failedSectionCount,
    pluginIds: [...pluginIds],
    novelMappings,
    manifest,
  };
};
