import NativeFile from '@modules/native-file';
import NativeZipArchive from '@modules/native-zip-archive';
import { createBackup, pruneAutomaticBackups, restoreBackup } from '../local';
import { finalizeRestoredPlugins, type RestoreResult } from '../restoreResult';
import {
  assertSupportedBackupArchive,
  clearRestoreWorkingFiles,
  clearRestoreWorkingFilesAfterRestore,
  prepareBackupData,
  restoreData,
} from '../utils';

jest.mock('../utils', () => ({
  assertSupportedBackupArchive: jest.fn(),
  CACHE_DIR_PATH: '/cache/BackupData',
  RESTORE_SOURCE_COPY_PATH: '/cache/BackupData-source.zip',
  clearRestoreWorkingFiles: jest.fn(),
  clearRestoreWorkingFilesAfterRestore: jest.fn(),
  isPickedBackupPath: jest.fn(() => false),
  prepareBackupData: jest.fn(),
  restoreData: jest.fn(),
}));

jest.mock('../restoreResult', () => ({
  finalizeRestoredPlugins: jest.fn(),
  getRestoreCompletionText: jest.fn(),
}));

jest.mock('../backupResult', () => ({
  getBackupCompletionText: jest.fn(() => 'Backup created'),
}));

jest.mock('@utils/Storages', () => ({
  NOVEL_STORAGE: '/storage/Novels',
  PLUGIN_STORAGE: '/storage/Plugins',
  ROOT_STORAGE: '/storage',
}));

jest.mock('@utils/sleep', () => ({
  sleep: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

describe('local selective backup', () => {
  it('creates archives only for selected file sections', async () => {
    jest.mocked(prepareBackupData).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest.mocked(NativeZipArchive.zip).mockResolvedValue(undefined);
    jest.mocked(NativeFile.copyFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest
      .mocked(NativeFile.readDir)
      .mockResolvedValue([
        { name: 'index.js', path: '/storage/Plugins/a', isDirectory: false },
      ]);

    await createBackup({
      destinationUri: 'content://backup.zip',
      options: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: false,
      },
    });

    expect(prepareBackupData).toHaveBeenCalledWith('/cache/BackupData', {
      library: true,
      settings: true,
      plugins: true,
      downloadedFiles: false,
    });
    expect(NativeZipArchive.zip).toHaveBeenCalledWith(
      '/storage/Plugins',
      '/cache/BackupData/plugins.zip',
    );
    expect(NativeZipArchive.zip).not.toHaveBeenCalledWith(
      '/storage/Novels',
      expect.any(String),
    );
    expect(NativeZipArchive.zip).toHaveBeenCalledWith(
      '/cache/BackupData',
      '/cache/BackupData.zip',
    );
  });

  it('archives an empty or missing section through a marker file', async () => {
    jest.mocked(prepareBackupData).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest.mocked(NativeZipArchive.zip).mockResolvedValue(undefined);
    jest.mocked(NativeFile.copyFile).mockResolvedValue(undefined);
    jest
      .mocked(NativeFile.exists)
      .mockImplementation(
        async path => path !== '/storage/Novels' && !path.includes('Empty'),
      );
    jest
      .mocked(NativeFile.readDir)
      .mockImplementation(async path =>
        path === '/storage/Plugins'
          ? [{ name: 'x', path: '/storage/Plugins/x', isDirectory: true }]
          : [],
      );

    await createBackup({
      destinationUri: 'content://backup.zip',
      options: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: true,
      },
    });

    const zipped = jest.mocked(NativeZipArchive.zip).mock.calls;
    expect(zipped).toContainEqual([
      '/mock/caches/BackupEmptySection-plugins.zip',
      '/cache/BackupData/plugins.zip',
    ]);
    expect(zipped).toContainEqual([
      '/mock/caches/BackupEmptySection-novel-files.zip',
      '/cache/BackupData/novel-files.zip',
    ]);
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      '/mock/caches/BackupEmptySection-plugins.zip/.lnreader-empty-section',
      '',
    );
  });

  it('writes directory backups via copyFileToDirectory after ensuring local folders exist', async () => {
    jest.clearAllMocks();
    jest.mocked(prepareBackupData).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest.mocked(NativeZipArchive.zip).mockResolvedValue(undefined);
    jest.mocked(NativeFile.copyFileToDirectory).mockResolvedValue({
      uri: '/storage/Backups/lnreader_backup_1000.zip',
      size: 128,
    });
    jest.mocked(NativeFile.exists).mockResolvedValue(false);

    const result = await createBackup({
      directoryUri: '/storage/Backups',
      fileName: 'lnreader_backup_1000.zip',
      options: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: false,
      },
    });

    expect(result).toEqual({
      uri: '/storage/Backups/lnreader_backup_1000.zip',
      backupResult: { failedNovelCount: 0, failedSectionCount: 0 },
    });
    expect(NativeFile.mkdir).toHaveBeenCalledWith('/storage/Backups');
    expect(NativeFile.copyFileToDirectory).toHaveBeenCalledWith(
      '/cache/BackupData.zip',
      '/storage/Backups',
      'lnreader_backup_1000.zip',
      'application/zip',
      true,
    );
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
  });

  it('writes SAF directory backups via copyFileToDirectory without calling mkdir', async () => {
    jest.clearAllMocks();
    jest.mocked(prepareBackupData).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest.mocked(NativeZipArchive.zip).mockResolvedValue(undefined);
    jest
      .mocked(NativeFile.copyFileToDirectory)
      .mockResolvedValue({ uri: 'content://backup.zip', size: 128 });
    jest.mocked(NativeFile.exists).mockResolvedValue(false);

    const safUri =
      'content://com.android.externalstorage.documents/tree/primary%3ABackups';
    const result = await createBackup({
      directoryUri: safUri,
      fileName: 'lnreader_backup_2000.zip',
      options: {
        library: true,
        settings: true,
        plugins: true,
        downloadedFiles: false,
      },
    });

    expect(result).toEqual({
      uri: 'content://backup.zip',
      backupResult: { failedNovelCount: 0, failedSectionCount: 0 },
    });

    expect(NativeFile.mkdir).not.toHaveBeenCalledWith(safUri);
    expect(NativeFile.copyFileToDirectory).toHaveBeenCalledWith(
      '/cache/BackupData.zip',
      safUri,
      'lnreader_backup_2000.zip',
      'application/zip',
      true,
    );
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
  });
});

describe('pruneAutomaticBackups', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes only oldest automatic backup files beyond maxCount', async () => {
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'lnreader_backup_100.zip',
        path: '/backups/lnreader_backup_100.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_300.zip',
        path: '/backups/lnreader_backup_300.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_200.zip',
        path: '/backups/lnreader_backup_200.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_400.zip',
        path: '/backups/lnreader_backup_400.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_2026-12-25_18_53.zip',
        path: '/backups/lnreader_backup_2026-12-25_18_53.zip',
        isDirectory: false,
      },
      {
        name: 'notes.txt',
        path: '/backups/notes.txt',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_500.zip.tmp',
        path: '/backups/lnreader_backup_500.zip.tmp',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_9999.zip',
        path: '/backups/lnreader_backup_9999.zip',
        isDirectory: true,
      },
    ]);

    await pruneAutomaticBackups('/backups', 2);

    expect(NativeFile.unlink).toHaveBeenCalledTimes(2);
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/backups/lnreader_backup_200.zip',
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/backups/lnreader_backup_100.zip',
    );
  });

  it('does nothing when maxCount is 0 or invalid', async () => {
    await pruneAutomaticBackups('/backups', 0);
    await pruneAutomaticBackups('/backups', -1);
    await pruneAutomaticBackups('/backups', 1.5);
    await pruneAutomaticBackups('/backups', Number.NaN);

    expect(NativeFile.readDir).not.toHaveBeenCalled();
    expect(NativeFile.unlink).not.toHaveBeenCalled();
  });

  it('always keeps protectedFileName even with an older timestamp', async () => {
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'lnreader_backup_100.zip',
        path: '/backups/lnreader_backup_100.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_200.zip',
        path: '/backups/lnreader_backup_200.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_300.zip',
        path: '/backups/lnreader_backup_300.zip',
        isDirectory: false,
      },
    ]);

    await pruneAutomaticBackups('/backups', 2, {
      fileName: 'lnreader_backup_100.zip',
    });

    expect(NativeFile.unlink).toHaveBeenCalledTimes(1);
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/backups/lnreader_backup_200.zip',
    );
  });

  it('protects exact URI when duplicate display names exist with maxCount=1', async () => {
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'lnreader_backup_100.zip',
        path: 'content://tree/doc-old',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_100.zip',
        path: 'content://tree/doc-new',
        isDirectory: false,
      },
    ]);

    await pruneAutomaticBackups('/backups', 1, {
      uri: 'content://tree/doc-new',
      fileName: 'lnreader_backup_100.zip',
    });

    expect(NativeFile.unlink).toHaveBeenCalledTimes(1);
    expect(NativeFile.unlink).toHaveBeenCalledWith('content://tree/doc-old');
  });

  it('never deletes duplicate protectedFileName entries when no URI matches', async () => {
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'lnreader_backup_100.zip',
        path: 'content://tree/doc-a',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_200.zip',
        path: 'content://tree/doc-b',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_100.zip',
        path: 'content://tree/doc-c',
        isDirectory: false,
      },
    ]);

    await pruneAutomaticBackups('/backups', 1, {
      fileName: 'lnreader_backup_100.zip',
    });

    expect(NativeFile.unlink).toHaveBeenCalledTimes(1);
    expect(NativeFile.unlink).toHaveBeenCalledWith('content://tree/doc-b');
  });

  it('protects an opaque SAF document URI even when display name does not match', async () => {
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'lnreader_backup_100.zip',
        path: 'content://tree/backups/document/opaque-42',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_200.zip',
        path: 'content://tree/backups/document/opaque-99',
        isDirectory: false,
      },
    ]);

    await pruneAutomaticBackups('/backups', 1, {
      uri: 'content://tree/backups/document/opaque-42',
      fileName: 'opaque-42',
    });

    expect(NativeFile.unlink).toHaveBeenCalledTimes(1);
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      'content://tree/backups/document/opaque-99',
    );
  });

  it('swallows readDir errors and continues past per-file unlink errors', async () => {
    jest
      .mocked(NativeFile.readDir)
      .mockRejectedValueOnce(new Error('permission denied'));
    await expect(pruneAutomaticBackups('/backups', 1)).resolves.toBeUndefined();

    jest.mocked(NativeFile.readDir).mockResolvedValueOnce([
      {
        name: 'lnreader_backup_300.zip',
        path: '/backups/lnreader_backup_300.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_200.zip',
        path: '/backups/lnreader_backup_200.zip',
        isDirectory: false,
      },
      {
        name: 'lnreader_backup_100.zip',
        path: '/backups/lnreader_backup_100.zip',
        isDirectory: false,
      },
    ]);
    jest
      .mocked(NativeFile.unlink)
      .mockRejectedValueOnce(new Error('unlink failed'))
      .mockResolvedValueOnce(undefined);

    await expect(pruneAutomaticBackups('/backups', 1)).resolves.toBeUndefined();
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/backups/lnreader_backup_200.zip',
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/backups/lnreader_backup_100.zip',
    );
  });
});

const restoreResultFor = (
  sections: RestoreResult['manifest']['sections'],
): RestoreResult => ({
  novelCount: 1,
  failedNovelCount: 0,
  categoryCount: 0,
  failedCategoryCount: 0,
  settingsRestored: true,
  failedSectionCount: 0,
  pluginIds: ['restored'],
  novelMappings: [],
  manifest: { appVersion: '2.1.0', formatVersion: 2, sections },
});

const withPlugins = {
  library: true,
  settings: true,
  plugins: true,
  downloadedFiles: false,
};

describe('local restore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NativeZipArchive.openArchive).mockResolvedValue(7);
    jest
      .mocked(NativeZipArchive.archiveEntryExists)
      .mockImplementation(async (_, path) => path === 'plugins.zip');
    jest.mocked(NativeZipArchive.unzip).mockResolvedValue(undefined);
    jest.mocked(NativeFile.exists).mockResolvedValue(false);
    jest.mocked(finalizeRestoredPlugins).mockResolvedValue([]);
  });

  it('reads the picked backup in place instead of copying and unpacking it', async () => {
    jest.mocked(restoreData).mockImplementationOnce(async source => {
      expect(typeof source).not.toBe('string');
      await (source as Exclude<typeof source, string>).readFile(
        'Category.json',
      );
      return restoreResultFor(withPlugins);
    });

    await restoreBackup({ sourceUri: 'content://backup.zip' });

    expect(NativeZipArchive.openArchive).toHaveBeenCalledWith(
      'content://backup.zip',
    );
    expect(NativeZipArchive.readArchiveFile).toHaveBeenCalledWith(
      7,
      'Category.json',
    );
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
    expect(NativeZipArchive.unzip).not.toHaveBeenCalledWith(
      expect.stringContaining('backup.zip'),
      expect.any(String),
    );
    expect(NativeZipArchive.closeArchive).toHaveBeenCalledWith(7);
  });

  it('takes a section archive out of the backup, extracts it and deletes it', async () => {
    const restoreResult = restoreResultFor(withPlugins);
    jest.mocked(restoreData).mockResolvedValueOnce(restoreResult);

    await restoreBackup({ sourceUri: 'content://backup.zip' });

    expect(NativeZipArchive.extractArchiveFile).toHaveBeenCalledWith(
      7,
      'plugins.zip',
      '/cache/BackupData/plugins.zip',
    );
    expect(NativeZipArchive.unzip).toHaveBeenCalledWith(
      '/cache/BackupData/plugins.zip',
      '/storage/Plugins',
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/cache/BackupData/plugins.zip',
    );
    expect(finalizeRestoredPlugins).toHaveBeenCalledWith(restoreResult);
    expect(
      jest.mocked(finalizeRestoredPlugins).mock.invocationCallOrder[0],
    ).toBeGreaterThan(
      jest.mocked(NativeZipArchive.unzip).mock.invocationCallOrder[0],
    );
  });

  it('reads a local copy when the picked backup cannot be read in place', async () => {
    jest
      .mocked(NativeZipArchive.openArchive)
      .mockRejectedValueOnce(
        Object.assign(new Error('stream only'), { code: 'NOT_SEEKABLE' }),
      )
      .mockResolvedValueOnce(9);
    jest
      .mocked(restoreData)
      .mockResolvedValueOnce(restoreResultFor(withPlugins));

    await restoreBackup({ sourceUri: 'content://stream.zip' });

    expect(NativeFile.copyFile).toHaveBeenCalledWith(
      'content://stream.zip',
      '/cache/BackupData-source.zip',
    );
    expect(NativeZipArchive.openArchive).toHaveBeenLastCalledWith(
      '/cache/BackupData-source.zip',
    );
    expect(NativeZipArchive.closeArchive).toHaveBeenCalledWith(9);
    expect(clearRestoreWorkingFilesAfterRestore).toHaveBeenCalledWith(
      'content://stream.zip',
    );
  });

  it('fails without copying when the picked backup is not a readable archive', async () => {
    jest.mocked(NativeZipArchive.openArchive).mockRejectedValueOnce(
      Object.assign(new Error('Not a zip archive'), {
        code: 'OPEN_ARCHIVE_FAILED',
      }),
    );

    await expect(
      restoreBackup({ sourceUri: 'content://broken.zip' }),
    ).rejects.toThrow('Not a zip archive');
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
    expect(restoreData).not.toHaveBeenCalled();
  });

  it('restores an empty section archive that this Android cannot open', async () => {
    jest
      .mocked(restoreData)
      .mockResolvedValueOnce(restoreResultFor(withPlugins));
    jest.mocked(NativeZipArchive.unzip).mockImplementation(async source => {
      if (source.endsWith('plugins.zip')) {
        throw new Error('No entries');
      }
    });

    await expect(
      restoreBackup({ sourceUri: 'content://backup.zip' }),
    ).resolves.toBeUndefined();
    expect(finalizeRestoredPlugins).toHaveBeenCalled();
  });

  it('rejects a restore whose selected section archive is absent', async () => {
    jest
      .mocked(restoreData)
      .mockResolvedValueOnce(restoreResultFor(withPlugins));
    jest.mocked(NativeZipArchive.archiveEntryExists).mockResolvedValue(false);

    await expect(
      restoreBackup({ sourceUri: 'content://backup.zip' }),
    ).rejects.toThrow('backupScreen.invalidBackupFolder');
    expect(finalizeRestoredPlugins).not.toHaveBeenCalled();
  });

  it('clears working files before and after a restore that succeeds', async () => {
    jest
      .mocked(restoreData)
      .mockResolvedValueOnce(restoreResultFor(withPlugins));

    await restoreBackup({ sourceUri: 'content://backup.zip' });

    expect(clearRestoreWorkingFiles).toHaveBeenCalledWith(
      'content://backup.zip',
    );
    expect(
      jest.mocked(clearRestoreWorkingFiles).mock.invocationCallOrder[0],
    ).toBeLessThan(
      jest.mocked(NativeZipArchive.openArchive).mock.invocationCallOrder[0],
    );
    expect(clearRestoreWorkingFilesAfterRestore).toHaveBeenCalledWith(
      'content://backup.zip',
    );
    expect(
      jest.mocked(clearRestoreWorkingFilesAfterRestore).mock
        .invocationCallOrder[0],
    ).toBeGreaterThan(
      jest.mocked(NativeZipArchive.closeArchive).mock.invocationCallOrder[0],
    );
  });

  it('clears working files after a restore that fails part-way', async () => {
    jest.mocked(restoreData).mockRejectedValueOnce(new Error('disk full'));

    await expect(
      restoreBackup({ sourceUri: 'content://backup.zip' }),
    ).rejects.toThrow('disk full');

    expect(NativeZipArchive.closeArchive).toHaveBeenCalledWith(7);
    expect(clearRestoreWorkingFilesAfterRestore).toHaveBeenCalledWith(
      'content://backup.zip',
    );
  });

  it('rejects an unsupported backup before copying or changing anything, then clears working files', async () => {
    jest
      .mocked(assertSupportedBackupArchive)
      .mockRejectedValueOnce(new Error('backupScreen.unsupportedBackupFormat'));

    await expect(
      restoreBackup({ sourceUri: 'content://backup.zip' }),
    ).rejects.toThrow('backupScreen.unsupportedBackupFormat');

    expect(assertSupportedBackupArchive).toHaveBeenCalledWith(
      'content://backup.zip',
    );
    expect(NativeZipArchive.openArchive).not.toHaveBeenCalled();
    expect(NativeFile.copyFile).not.toHaveBeenCalled();
    expect(NativeZipArchive.unzip).not.toHaveBeenCalled();
    expect(restoreData).not.toHaveBeenCalled();
    expect(clearRestoreWorkingFilesAfterRestore).toHaveBeenCalledWith(
      'content://backup.zip',
    );
  });
});
