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

const S3_BACKUP_ARCHIVE_PATH = `${CACHE_DIR_PATH}-s3.zip`;
const S3_RESTORE_ARCHIVE_PATH = `${CACHE_DIR_PATH}-s3-restore.zip`;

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
  { backupName, options }: S3BackupData,
  setMeta?: TaskProgressUpdater,
) => {
  try {
    const config = await getS3Config();
    if (!config) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
    }

    const backupResult = await packageBackupToArchive(
      S3_BACKUP_ARCHIVE_PATH,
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
      S3_BACKUP_ARCHIVE_PATH,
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
    await cleanupFile(S3_BACKUP_ARCHIVE_PATH);
    await cleanupFile(CACHE_DIR_PATH);
  }
};

export const s3Restore = async (
  { objectKey }: S3RestoreData,
  setMeta?: TaskProgressUpdater,
) => {
  try {
    const config = await getS3Config();
    if (!config) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
    }

    setMeta?.(meta => ({
      ...meta,
      isRunning: true,
      progress: 0 / 4,
      progressText: getString('backupScreen.downloadingData'),
    }));

    await cleanupFile(S3_RESTORE_ARCHIVE_PATH);
    await downloadBackup(
      config,
      objectKey,
      S3_RESTORE_ARCHIVE_PATH,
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

    await restoreFromArchiveFile(S3_RESTORE_ARCHIVE_PATH, setMeta);
  } catch (error) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    await cleanupFile(S3_RESTORE_ARCHIVE_PATH);
  }
};
