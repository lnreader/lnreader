import { sleep } from '@utils/sleep';
import { download, upload } from '@api/remote';
import { getString } from '@i18n/translations';
import NativeFile from '@modules/native-file';
import {
  CACHE_DIR_PATH,
  clearRestoreWorkingFiles,
  clearRestoreWorkingFilesAfterRestore,
  prepareBackupData,
  restoreData,
} from '../utils';
import {
  finalizeRestoredPlugins,
  getRestoreCompletionText,
} from '../restoreResult';
import { getBackupCompletionText } from '../backupResult';
import { ZipBackupName } from '../types';
import type {
  SelfHostData,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import {
  getBackupSectionSource,
  getLegacyFilesRestorePath,
  getNovelFilesRestorePath,
  extractSectionArchive,
  removeEmptySectionMarker,
  getSelectedBackupFileSections,
  restoreLegacyFiles,
  restoreNovelFiles,
} from '../fileSections';
import { resolveBackupOptions } from '../options';

const cleanupStagingCache = async () => {
  try {
    if (await NativeFile.exists(CACHE_DIR_PATH)) {
      await NativeFile.unlink(CACHE_DIR_PATH);
    }
  } catch {
    // Best-effort cache cleanup; next backup/restore overwrites it.
  }
};

export const createSelfHostBackup = async (
  { host, backupFolder, options: requestedOptions }: SelfHostData,
  setMeta: TaskProgressUpdater,
) => {
  const options = resolveBackupOptions(requestedOptions);
  setMeta(meta => ({
    ...meta,
    isRunning: true,
    progress: 0 / 3,
    progressText: getString('backupScreen.preparingData'),
  }));

  try {
    const backupResult = await prepareBackupData(CACHE_DIR_PATH, options);

    setMeta(meta => ({
      ...meta,
      progress: 1 / 3,
      progressText: getString('backupScreen.uploadingData'),
    }));

    await sleep(200);

    await upload(host, backupFolder, ZipBackupName.DATA, CACHE_DIR_PATH);

    setMeta(meta => ({
      ...meta,
      progress: 2 / 3,
      progressText: getString('backupScreen.uploadingSelectedFiles'),
    }));

    await sleep(200);

    for (const section of getSelectedBackupFileSections(options)) {
      await upload(
        host,
        backupFolder,
        section.archiveName,
        await getBackupSectionSource(section),
      );
    }

    const completionText = getBackupCompletionText(backupResult);
    setMeta(meta => ({
      ...meta,
      progress: 3 / 3,
      isRunning: false,
      progressText: completionText,
      completionText,
    }));
  } finally {
    await cleanupStagingCache();
  }
};

const restoreFromSelfHost = async (
  { host, backupFolder }: SelfHostData,
  setMeta: TaskProgressUpdater,
) => {
  setMeta(meta => ({
    ...meta,
    isRunning: true,
    progress: 0 / 3,
    progressText: getString('backupScreen.downloadingData'),
  }));

  await clearRestoreWorkingFiles();
  await download(host, backupFolder, ZipBackupName.DATA, CACHE_DIR_PATH);

  setMeta(meta => ({
    ...meta,
    progress: 1 / 3,
    progressText: getString('backupScreen.restoringData'),
  }));

  await sleep(200);

  const restoreResult = await restoreData(CACHE_DIR_PATH, setMeta);

  setMeta(meta => ({
    ...meta,
    progress: 2 / 3,
    progressText: getString('backupScreen.restoringSelectedFiles'),
  }));

  await sleep(200);

  if (restoreResult.manifest.formatVersion === 1) {
    const legacyFilesRestorePath = getLegacyFilesRestorePath(CACHE_DIR_PATH);
    await download(
      host,
      backupFolder,
      ZipBackupName.DOWNLOAD,
      legacyFilesRestorePath,
    );
    await restoreLegacyFiles(
      legacyFilesRestorePath,
      restoreResult.novelMappings,
    );
  } else {
    const novelFilesRestorePath = getNovelFilesRestorePath(CACHE_DIR_PATH);
    for (const section of getSelectedBackupFileSections(
      restoreResult.manifest.sections,
    )) {
      const destination =
        section.archiveName === ZipBackupName.NOVEL_FILES
          ? novelFilesRestorePath
          : section.storagePath;
      await extractSectionArchive(() =>
        download(host, backupFolder, section.archiveName, destination),
      );
      await removeEmptySectionMarker(destination);
    }
    if (restoreResult.manifest.sections.downloadedFiles) {
      await restoreNovelFiles(
        novelFilesRestorePath,
        restoreResult.novelMappings,
      );
    }
  }
  const missingPluginIds = await finalizeRestoredPlugins(restoreResult);
  const completionText = getRestoreCompletionText(
    restoreResult,
    missingPluginIds,
  );

  setMeta(meta => ({
    ...meta,
    progress: 3 / 3,
    isRunning: false,
    progressText: completionText,
    completionText,
  }));
};

export const selfHostRestore = async (
  data: SelfHostData,
  setMeta: TaskProgressUpdater,
) => {
  try {
    await restoreFromSelfHost(data, setMeta);
  } finally {
    await clearRestoreWorkingFilesAfterRestore();
  }
};
