import { CACHE_DIR_PATH } from '../utils';
import { getBackupCompletionText } from '../backupResult';
import { packageBackupToArchive, restoreFromArchiveFile } from '../archive';
import NativeFile from '@modules/native-file';
import { getString } from '@i18n/translations';
import type { TaskProgressUpdater } from '@services/backgroundTasks/contracts';
import type { BackupOptions } from '../options';

export type LocalBackupDestination =
  | {
      destinationUri: string;
      directoryUri?: undefined;
      fileName?: undefined;
    }
  | {
      directoryUri: string;
      fileName?: string;
      destinationUri?: undefined;
    };

export type ProtectedAutomaticBackup = {
  uri?: string;
  fileName?: string;
};

const AUTOMATIC_BACKUP_FILENAME_PATTERN = /^lnreader_backup_(\d+)\.zip$/;

const normalizeUri = (value: string) => value.replace(/^file:\/\//, '');

export const pruneAutomaticBackups = async (
  directoryUri: string,
  maxCount: number,
  protectedTarget?: ProtectedAutomaticBackup,
) => {
  if (!Number.isInteger(maxCount) || maxCount <= 0) {
    return;
  }

  let entries;
  try {
    entries = await NativeFile.readDir(directoryUri);
  } catch {
    return;
  }

  const automaticBackups = entries.flatMap(entry => {
    if (entry.isDirectory) {
      return [];
    }
    const match = AUTOMATIC_BACKUP_FILENAME_PATTERN.exec(entry.name);
    if (!match) {
      return [];
    }
    return [
      {
        name: entry.name,
        path: entry.path,
        timestamp: Number(match[1]),
      },
    ];
  });

  if (automaticBackups.length <= maxCount) {
    return;
  }

  const normalizedProtectedUri = protectedTarget?.uri
    ? normalizeUri(protectedTarget.uri)
    : undefined;
  const hasExactUriMatch = Boolean(
    normalizedProtectedUri &&
    automaticBackups.some(
      entry => normalizeUri(entry.path) === normalizedProtectedUri,
    ),
  );
  const isProtected = (entry: { name: string; path: string }) => {
    if (hasExactUriMatch) {
      return normalizeUri(entry.path) === normalizedProtectedUri;
    }
    return Boolean(
      protectedTarget?.fileName && entry.name === protectedTarget.fileName,
    );
  };

  automaticBackups.sort((a, b) => {
    const aProtected = isProtected(a);
    const bProtected = isProtected(b);
    if (aProtected !== bProtected) {
      return aProtected ? -1 : 1;
    }
    return b.timestamp - a.timestamp || b.name.localeCompare(a.name);
  });

  for (const backup of automaticBackups.slice(maxCount)) {
    if (isProtected(backup)) {
      continue;
    }
    try {
      await NativeFile.unlink(backup.path);
    } catch {
      // Best-effort rotation; keep trying older entries without failing the backup.
    }
  }
};

export const createBackup = async (
  {
    destinationUri,
    directoryUri,
    fileName,
    options: requestedOptions,
  }: LocalBackupDestination & { options?: BackupOptions },
  setMeta?: TaskProgressUpdater,
) => {
  try {
    const archivePath = CACHE_DIR_PATH + '.zip';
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

    let savedUri: string;
    if (directoryUri) {
      if (!directoryUri.startsWith('content://')) {
        await NativeFile.mkdir(directoryUri);
      }
      const copyResult = await NativeFile.copyFileToDirectory(
        archivePath,
        directoryUri,
        fileName ?? `lnreader_backup_${Date.now()}.zip`,
        'application/zip',
        true,
      );
      savedUri = copyResult.uri;
    } else if (destinationUri) {
      await NativeFile.copyFile(archivePath, destinationUri);
      savedUri = destinationUri;
    } else {
      throw new Error('Missing local backup destination');
    }

    const completionText = getBackupCompletionText(backupResult);
    setMeta?.(meta => ({
      ...meta,
      progress: 4 / 4,
      isRunning: false,
      progressText: completionText,
      completionText,
    }));

    return { uri: savedUri, backupResult };
  } catch (error: any) {
    setMeta?.(meta => ({
      ...meta,
      isRunning: false,
    }));
    throw error;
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
