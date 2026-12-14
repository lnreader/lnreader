import { Paths } from 'expo-file-system';
import { downloadBackup, uploadBackup } from '@api/s3';
import { getS3Config } from '@hooks/persisted/useS3Backup';
import { getString } from '@i18n/translations';
import NativeFile from '@modules/native-file';
import type {
  S3BackupData,
  S3RestoreData,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import { packageBackupToArchive, restoreFromArchiveFile } from '../archive';
import { getBackupCompletionText } from '../backupResult';
import { CACHE_DIR_PATH } from '../utils';

// Stage transfer archives in expo-file-system's internal cacheDir rather than
// externalCacheDir: FilePermissionService only grants WRITE for non-existent
// files inside internal cacheDir/filesDir, otherwise DownloadTask rejects.
const getInternalCachePath = (filename: string) =>
  `${Paths.cache.uri.replace(/^file:\/\//, '').replace(/\/+$/, '')}/${filename}`;

const cleanupFile = async (path: string) => {
  try {
    if (await NativeFile.exists(path)) {
      await NativeFile.unlink(path);
    }
  } catch {
    // Best-effort cache cleanup; next backup/restore overwrites it.
  }
};

export const createS3Backup = async (
  { backupName, options, configVersion }: S3BackupData,
  setMeta?: TaskProgressUpdater,
) => {
  const archivePath = getInternalCachePath('BackupData-s3.zip');
  try {
    const config = await getS3Config();
    if (!config) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
    }
    if (config.configVersion !== configVersion) {
      throw new Error(getString('backupScreen.s3.configurationChanged'));
    }

    const backupResult = await packageBackupToArchive(
      archivePath,
      options,
      setMeta,
    );

    setMeta?.(meta => ({
      ...meta,
      progress: 3 / 4,
      progressText: getString('backupScreen.uploadingData'),
    }));

    await uploadBackup(
      config,
      backupName,
      archivePath,
      ({ transferred, total }) => {
        if (total > 0) {
          const ratio = Math.min(1, transferred / total);
          setMeta?.(meta => ({
            ...meta,
            progress: 3 / 4 + ratio * (1 / 4),
          }));
        }
      },
    );

    const completionText = getBackupCompletionText(backupResult);
    setMeta?.(meta => ({
      ...meta,
      progress: 4 / 4,
      isRunning: false,
      progressText: completionText,
      completionText,
    }));
  } catch (error) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    await cleanupFile(archivePath);
    await cleanupFile(CACHE_DIR_PATH);
  }
};

export const s3Restore = async (
  { objectKey, configVersion }: S3RestoreData,
  setMeta?: TaskProgressUpdater,
) => {
  const archivePath = getInternalCachePath('BackupData-s3-restore.zip');
  try {
    const config = await getS3Config();
    if (!config) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
    }
    if (config.configVersion !== configVersion) {
      throw new Error(getString('backupScreen.s3.configurationChanged'));
    }

    setMeta?.(meta => ({
      ...meta,
      isRunning: true,
      progress: 0 / 4,
      progressText: getString('backupScreen.downloadingData'),
    }));

    await cleanupFile(archivePath);
    await downloadBackup(
      config,
      objectKey,
      archivePath,
      ({ transferred, total }) => {
        if (total > 0) {
          const ratio = Math.min(1, transferred / total);
          setMeta?.(meta => ({
            ...meta,
            progress: ratio * (1 / 4),
          }));
        }
      },
    );

    await restoreFromArchiveFile(archivePath, setMeta);
  } catch (error) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    await cleanupFile(archivePath);
  }
};
