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

const WEBDAV_BACKUP_ARCHIVE_PATH = `${CACHE_DIR_PATH}-webdav.zip`;
const WEBDAV_RESTORE_ARCHIVE_PATH = `${CACHE_DIR_PATH}-webdav-restore.zip`;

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
  { backupName, options }: WebDavBackupData,
  setMeta?: TaskProgressUpdater,
) => {
  try {
    const config = await getWebDavConfig();
    if (!config) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }

    const backupResult = await packageBackupToArchive(
      WEBDAV_BACKUP_ARCHIVE_PATH,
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
      WEBDAV_BACKUP_ARCHIVE_PATH,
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
    await cleanupFile(WEBDAV_BACKUP_ARCHIVE_PATH);
    await cleanupFile(CACHE_DIR_PATH);
  }
};

export const webDavRestore = async (
  { remotePath }: WebDavRestoreData,
  setMeta?: TaskProgressUpdater,
) => {
  try {
    const config = await getWebDavConfig();
    if (!config) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }

    setMeta?.(meta => ({
      ...meta,
      isRunning: true,
      progress: 0 / 4,
      progressText: getString('backupScreen.downloadingData'),
    }));

    await cleanupFile(WEBDAV_RESTORE_ARCHIVE_PATH);
    await downloadBackup(
      config,
      remotePath,
      WEBDAV_RESTORE_ARCHIVE_PATH,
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

    await restoreFromArchiveFile(WEBDAV_RESTORE_ARCHIVE_PATH, setMeta);
  } catch (error) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    await cleanupFile(WEBDAV_RESTORE_ARCHIVE_PATH);
  }
};
