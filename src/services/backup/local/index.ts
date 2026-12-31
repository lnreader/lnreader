import { CACHE_DIR_PATH } from '../utils';
import { getBackupCompletionText } from '../backupResult';
import { packageBackupToArchive, restoreFromArchiveFile } from '../archive';
import NativeFile from '@modules/native-file';
import { getString } from '@i18n/translations';
import type { TaskProgressUpdater } from '@services/backgroundTasks/contracts';
import type { BackupOptions } from '../options';

const cleanupPath = async (path: string) => {
  try {
    if (await NativeFile.exists(path)) {
      await NativeFile.unlink(path);
    }
  } catch {
    // Best-effort cache cleanup; next backup/restore overwrites it.
  }
};

export const createBackup = async (
  {
    destinationUri,
    options: requestedOptions,
  }: { destinationUri: string; options?: BackupOptions },
  setMeta?: TaskProgressUpdater,
) => {
  const archivePath = CACHE_DIR_PATH + '.zip';
  try {
    const backupResult = await packageBackupToArchive(
      archivePath,
      requestedOptions,
      setMeta,
    );

    setMeta?.(meta => ({
      ...meta,
      progress: 3 / 4,
      progressText: getString('backupScreen.savingBackup'),
    }));

    await NativeFile.copyFile(archivePath, destinationUri);

    const completionText = getBackupCompletionText(backupResult);
    setMeta?.(meta => ({
      ...meta,
      progress: 4 / 4,
      isRunning: false,
      progressText: completionText,
      completionText,
    }));
  } catch (error: any) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  } finally {
    await cleanupPath(archivePath);
    await cleanupPath(CACHE_DIR_PATH);
  }
};

export const restoreBackup = async (
  { sourceUri }: { sourceUri: string },
  setMeta?: TaskProgressUpdater,
) => {
  try {
    setMeta?.(meta => ({
      ...meta,
      isRunning: true,
      progress: 0 / 4,
      progressText: getString('backupScreen.downloadingData'),
    }));

    await restoreFromArchiveFile(sourceUri, setMeta);
  } catch (error: any) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
  }
};
