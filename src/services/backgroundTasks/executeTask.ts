import { createDriveBackup, driveRestore } from '../backup/drive';
import {
  createBackup,
  pruneAutomaticBackups,
  restoreBackup,
} from '../backup/local';
import { resolveAutomaticBackupOptions } from '../backup/options';
import {
  UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT,
  resolveAutomaticBackupMaxCount,
} from './automaticBackupSchedule';
import { createS3Backup, s3Restore } from '../backup/s3';
import { createSelfHostBackup, selfHostRestore } from '../backup/selfhost';
import { createWebDavBackup, webDavRestore } from '../backup/webdav';
import { downloadChapters } from '../download/downloadChapter';
import { exportEpub } from '../epub/export';
import { importEpubBatch } from '../epub/import';
import { migrateNovel } from '../migrate/migrateNovel';
import { updateLibrary } from '../updates';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import { APP_SETTINGS, type AppSettings } from '@hooks/persisted/useSettings';
import type {
  BackgroundTask,
  BackgroundTaskEnqueuer,
  BackgroundTaskExecutionContext,
  TaskProgressUpdater,
} from './contracts';

const decodeSafSegment = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const resolveAutomaticBackupTarget = (
  data: { destinationUri?: string; directoryUri?: string; fileName?: string },
  configuredDirectoryUri?: string,
): { directoryUri?: string; fileName?: string } => {
  if (data.directoryUri) {
    return {
      directoryUri: data.directoryUri,
      fileName: data.fileName,
    };
  }
  if (data.destinationUri) {
    if (!data.destinationUri.startsWith('content://')) {
      const separatorIndex = data.destinationUri.lastIndexOf('/');
      return {
        directoryUri:
          separatorIndex > 0
            ? data.destinationUri.slice(0, separatorIndex)
            : undefined,
        fileName:
          separatorIndex >= 0 && separatorIndex < data.destinationUri.length - 1
            ? data.destinationUri.slice(separatorIndex + 1)
            : undefined,
      };
    }

    const documentMarkerIndex = data.destinationUri.indexOf('/document/');
    if (documentMarkerIndex > 0) {
      const treeUri = data.destinationUri.slice(0, documentMarkerIndex);
      const rawDocumentId = data.destinationUri
        .slice(documentMarkerIndex + '/document/'.length)
        .split(/[?#]/, 1)[0];
      const decodedDocumentId = decodeSafSegment(rawDocumentId);
      const trailingName = decodedDocumentId
        .slice(
          Math.max(
            decodedDocumentId.lastIndexOf('/'),
            decodedDocumentId.lastIndexOf(':'),
          ) + 1,
        )
        .trim();
      return {
        directoryUri: treeUri,
        fileName: trailingName || undefined,
      };
    }
  }
  return {
    directoryUri: configuredDirectoryUri || undefined,
    fileName: undefined,
  };
};

export const executeBackgroundTask = async (
  task: BackgroundTask,
  updateProgress: TaskProgressUpdater,
  enqueue: BackgroundTaskEnqueuer,
  context: BackgroundTaskExecutionContext,
) => {
  switch (task.name) {
    case 'IMPORT_EPUB':
      return importEpubBatch(task.data, updateProgress);
    case 'EXPORT_EPUB':
      return exportEpub(task.data, updateProgress);
    case 'UPDATE_LIBRARY':
      return updateLibrary(task.data || {}, updateProgress, enqueue);
    case 'DRIVE_BACKUP':
      return createDriveBackup(task.data, updateProgress);
    case 'DRIVE_RESTORE':
      return driveRestore(task.data, updateProgress);
    case 'SELF_HOST_BACKUP':
      return createSelfHostBackup(task.data, updateProgress);
    case 'SELF_HOST_RESTORE':
      return selfHostRestore(task.data, updateProgress);
    case 'WEBDAV_BACKUP':
      return createWebDavBackup(task.data, updateProgress);
    case 'WEBDAV_RESTORE':
      return webDavRestore(task.data, updateProgress);
    case 'S3_BACKUP':
      return createS3Backup(task.data, updateProgress);
    case 'S3_RESTORE':
      return s3Restore(task.data, updateProgress);
    case 'LOCAL_BACKUP': {
      if (!task.data.automatic) {
        return createBackup(task.data, updateProgress);
      }

      const options = resolveAutomaticBackupOptions(
        getMMKVObject<AppSettings>(APP_SETTINGS)?.automaticBackupOptions,
      );
      const taskData = task.data.directoryUri
        ? {
            ...task.data,
            fileName: task.data.fileName ?? `lnreader_backup_${Date.now()}.zip`,
          }
        : task.data;
      const result = await createBackup(
        { ...taskData, options },
        updateProgress,
      );
      const latestSettings = getMMKVObject<AppSettings>(APP_SETTINGS);
      setMMKVObject(APP_SETTINGS, {
        ...latestSettings,
        lastAutomaticBackupAt: Date.now(),
      });
      const hasBackupWarnings =
        result?.backupResult &&
        (result.backupResult.failedNovelCount > 0 ||
          result.backupResult.failedSectionCount > 0);
      if (hasBackupWarnings) {
        return;
      }
      // New setups persist automaticBackupMaxCount when enabling the schedule,
      // so an unset value here means an existing upgraded setup.
      const maxCount = resolveAutomaticBackupMaxCount(
        latestSettings?.automaticBackupMaxCount,
        UNLIMITED_AUTOMATIC_BACKUP_MAX_COUNT,
      );
      const target = resolveAutomaticBackupTarget(
        taskData,
        latestSettings?.automaticBackupDirectoryUri,
      );
      if (target.directoryUri && maxCount > 0) {
        await pruneAutomaticBackups(target.directoryUri, maxCount, {
          uri: result?.uri ?? taskData.destinationUri,
          fileName: target.fileName,
        });
      }
      return;
    }
    case 'LOCAL_RESTORE':
      return restoreBackup(task.data, updateProgress);
    case 'MIGRATE_NOVEL':
      return migrateNovel(task.data, updateProgress, enqueue);
    case 'DOWNLOAD_CHAPTER':
      return downloadChapters(task.data, updateProgress, context);
  }
};
