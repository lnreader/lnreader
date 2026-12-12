import { Paths } from 'expo-file-system';
import { downloadBackup, uploadBackup } from '@api/webdav';
import { getWebDavConfig } from '@hooks/persisted/useWebDavBackup';
import { getString } from '@i18n/translations';
import NativeFile from '@modules/native-file';
import type {
  TaskProgressUpdater,
  WebDavBackupData,
  WebDavRestoreData,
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

export const createWebDavBackup = async (
  { backupName, options, configVersion }: WebDavBackupData,
  setMeta?: TaskProgressUpdater,
) => {
  const archivePath = getInternalCachePath('BackupData-webdav.zip');
  try {
    const config = await getWebDavConfig();
    if (!config) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }
    if (config.configVersion !== configVersion) {
      throw new Error(getString('backupScreen.webdav.configurationChanged'));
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

export const webDavRestore = async (
  { remotePath, configVersion }: WebDavRestoreData,
  setMeta?: TaskProgressUpdater,
) => {
  const archivePath = getInternalCachePath('BackupData-webdav-restore.zip');
  try {
    const config = await getWebDavConfig();
    if (!config) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }
    if (config.configVersion !== configVersion) {
      throw new Error(getString('backupScreen.webdav.configurationChanged'));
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
      remotePath,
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
