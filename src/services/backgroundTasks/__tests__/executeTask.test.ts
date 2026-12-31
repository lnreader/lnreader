import { APP_SETTINGS } from '@hooks/persisted/useSettings';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import { createBackup, pruneAutomaticBackups } from '@services/backup/local';
import { createS3Backup, s3Restore } from '@services/backup/s3';
import { createWebDavBackup, webDavRestore } from '@services/backup/webdav';
import {
  DEFAULT_AUTOMATIC_BACKUP_OPTIONS,
  type BackupOptions,
} from '@services/backup/options';
import { executeBackgroundTask } from '../executeTask';

jest.mock('@services/backup/local', () => ({
  createBackup: jest.fn(),
  pruneAutomaticBackups: jest.fn(),
}));
jest.mock('@services/backup/drive', () => ({}));
jest.mock('@services/backup/selfhost', () => ({}));
jest.mock('@services/backup/webdav', () => ({
  createWebDavBackup: jest.fn(),
  webDavRestore: jest.fn(),
}));
jest.mock('@services/backup/s3', () => ({
  createS3Backup: jest.fn(),
  s3Restore: jest.fn(),
}));
jest.mock('@services/download/downloadChapter', () => ({}));
jest.mock('@services/epub/export', () => ({}));
jest.mock('@services/epub/import', () => ({}));
jest.mock('@services/migrate/migrateNovel', () => ({}));
jest.mock('@services/updates', () => ({}));

const savedOptions: BackupOptions = {
  library: true,
  settings: true,
  plugins: false,
  downloadedFiles: false,
};
const destinationUri = 'file://backup.zip';
const updateProgress = jest.fn();
const context = { updateCheckpoint: jest.fn(), postWarning: jest.fn() };

describe('local backup task execution', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setMMKVObject(APP_SETTINGS, {});
  });

  it('uses the saved options when the automatic backup runs and preserves later edits', async () => {
    const newerOptions = { ...savedOptions, settings: false };
    setMMKVObject(APP_SETTINGS, { automaticBackupOptions: savedOptions });
    jest.mocked(createBackup).mockImplementationOnce(async () => {
      setMMKVObject(APP_SETTINGS, { automaticBackupOptions: newerOptions });
      return {
        uri: destinationUri,
        backupResult: { failedNovelCount: 0, failedSectionCount: 0 },
      };
    });

    const data = { automatic: true, destinationUri };
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(
      { ...data, options: savedOptions },
      updateProgress,
    );
    expect(getMMKVObject(APP_SETTINGS)).toEqual({
      automaticBackupOptions: newerOptions,
      lastAutomaticBackupAt: expect.any(Number),
    });
  });

  it('uses the automatic backup defaults when no options are saved', async () => {
    const data = { automatic: true, destinationUri };
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(
      { ...data, options: DEFAULT_AUTOMATIC_BACKUP_OPTIONS },
      updateProgress,
    );
  });

  it('honors explicitly saved automatic backup options with downloaded files enabled', async () => {
    const fullOptions: BackupOptions = {
      library: true,
      settings: true,
      plugins: true,
      downloadedFiles: true,
    };
    setMMKVObject(APP_SETTINGS, { automaticBackupOptions: fullOptions });

    const data = {
      automatic: true,
      directoryUri: '/storage/Backups',
      fileName: 'lnreader_backup_1000.zip',
    };
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(
      { ...data, options: fullOptions },
      updateProgress,
    );
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();
  });

  it('keeps existing upgraded setups unlimited when automaticBackupMaxCount is unset', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupIntervalHours: 24 });
    const data = {
      automatic: true,
      directoryUri: '/storage/Backups',
      fileName: 'lnreader_backup_1500.zip',
    };

    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(
      { ...data, options: DEFAULT_AUTOMATIC_BACKUP_OPTIONS },
      updateProgress,
    );
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();
  });

  it('respects configured automaticBackupMaxCount and skips pruning when unlimited', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupMaxCount: 3 });
    const data = {
      automatic: true,
      directoryUri: '/storage/Backups',
      fileName: 'lnreader_backup_2000.zip',
    };
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).toHaveBeenCalledWith('/storage/Backups', 3, {
      uri: undefined,
      fileName: 'lnreader_backup_2000.zip',
    });

    jest.mocked(pruneAutomaticBackups).mockClear();
    setMMKVObject(APP_SETTINGS, { automaticBackupMaxCount: 0 });
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();
  });

  it('does not prune old backups when createBackup fails or finishes with warnings', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupMaxCount: 5 });
    jest.mocked(createBackup).mockRejectedValueOnce(new Error('disk full'));
    const data = {
      automatic: true,
      directoryUri: '/storage/Backups',
      fileName: 'lnreader_backup_3000.zip',
    };

    await expect(
      executeBackgroundTask(
        { name: 'LOCAL_BACKUP', data },
        updateProgress,
        jest.fn(),
        context,
      ),
    ).rejects.toThrow('disk full');
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();

    jest.mocked(createBackup).mockResolvedValueOnce({
      uri: '/storage/Backups/lnreader_backup_3000.zip',
      backupResult: { failedNovelCount: 1, failedSectionCount: 0 },
    });
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();

    jest.mocked(createBackup).mockResolvedValueOnce({
      uri: '/storage/Backups/lnreader_backup_3000.zip',
      backupResult: { failedNovelCount: 0, failedSectionCount: 1 },
    });
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();
  });

  it('derives directory and file name for legacy automatic backup payloads', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupMaxCount: 5 });
    await executeBackgroundTask(
      {
        name: 'LOCAL_BACKUP',
        data: {
          automatic: true,
          destinationUri: '/storage/Backups/lnreader_backup_1000.zip',
        },
      },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).toHaveBeenCalledWith('/storage/Backups', 5, {
      uri: '/storage/Backups/lnreader_backup_1000.zip',
      fileName: 'lnreader_backup_1000.zip',
    });

    jest.mocked(pruneAutomaticBackups).mockClear();
    setMMKVObject(APP_SETTINGS, {
      automaticBackupDirectoryUri: 'content://tree/other',
      automaticBackupMaxCount: 5,
    });
    await executeBackgroundTask(
      {
        name: 'LOCAL_BACKUP',
        data: {
          automatic: true,
          destinationUri: 'content://tree/backups/document/backup.zip',
        },
      },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).toHaveBeenCalledWith(
      'content://tree/backups',
      5,
      {
        uri: 'content://tree/backups/document/backup.zip',
        fileName: 'backup.zip',
      },
    );

    jest.mocked(pruneAutomaticBackups).mockClear();
    await executeBackgroundTask(
      {
        name: 'LOCAL_BACKUP',
        data: {
          automatic: true,
          destinationUri: 'content://tree/backups/document/12345',
        },
      },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).toHaveBeenCalledWith(
      'content://tree/backups',
      5,
      {
        uri: 'content://tree/backups/document/12345',
        fileName: '12345',
      },
    );

    jest.mocked(pruneAutomaticBackups).mockClear();
    await executeBackgroundTask(
      {
        name: 'LOCAL_BACKUP',
        data: {
          automatic: true,
          destinationUri: 'content://legacy-provider/opaque-id',
        },
      },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(pruneAutomaticBackups).toHaveBeenCalledWith(
      'content://tree/other',
      5,
      {
        uri: 'content://legacy-provider/opaque-id',
        fileName: undefined,
      },
    );
  });

  it('passes the same generated file name to createBackup and pruneAutomaticBackups when omitted', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupMaxCount: 5 });
    jest.mocked(createBackup).mockResolvedValueOnce({
      uri: '/storage/Backups/returned-name.zip',
      backupResult: { failedNovelCount: 0, failedSectionCount: 0 },
    });
    await executeBackgroundTask(
      {
        name: 'LOCAL_BACKUP',
        data: {
          automatic: true,
          directoryUri: '/storage/Backups',
        },
      },
      updateProgress,
      jest.fn(),
      context,
    );

    const createdData = jest.mocked(createBackup).mock.calls[0][0];
    expect(createdData.fileName).toMatch(/^lnreader_backup_\d+\.zip$/);
    expect(pruneAutomaticBackups).toHaveBeenCalledWith('/storage/Backups', 5, {
      uri: '/storage/Backups/returned-name.zip',
      fileName: createdData.fileName,
    });
  });

  it('uses the manual backup selection independently of the saved options', async () => {
    setMMKVObject(APP_SETTINGS, { automaticBackupOptions: savedOptions });
    const data = {
      destinationUri,
      options: { ...savedOptions, plugins: true },
    };

    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(data, updateProgress);
    expect(pruneAutomaticBackups).not.toHaveBeenCalled();
    expect(getMMKVObject(APP_SETTINGS)).toEqual({
      automaticBackupOptions: savedOptions,
    });
  });

  it('dispatches WebDAV and S3 backup and restore tasks', async () => {
    const webDavBackupData = {
      backupName: 'dav-snap',
      options: savedOptions,
      configVersion: 1,
    };
    await executeBackgroundTask(
      { name: 'WEBDAV_BACKUP', data: webDavBackupData },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(createWebDavBackup).toHaveBeenCalledWith(
      webDavBackupData,
      updateProgress,
    );

    const webDavRestoreData = {
      remotePath: '/LNReader/dav-snap.zip',
      configVersion: 1,
    };
    await executeBackgroundTask(
      { name: 'WEBDAV_RESTORE', data: webDavRestoreData },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(webDavRestore).toHaveBeenCalledWith(
      webDavRestoreData,
      updateProgress,
    );

    const s3BackupData = {
      backupName: 's3-snap',
      options: savedOptions,
      configVersion: 2,
    };
    await executeBackgroundTask(
      { name: 'S3_BACKUP', data: s3BackupData },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(createS3Backup).toHaveBeenCalledWith(s3BackupData, updateProgress);

    const s3RestoreData = {
      objectKey: 'LNReader/s3-snap.zip',
      configVersion: 2,
    };
    await executeBackgroundTask(
      { name: 'S3_RESTORE', data: s3RestoreData },
      updateProgress,
      jest.fn(),
      context,
    );
    expect(s3Restore).toHaveBeenCalledWith(s3RestoreData, updateProgress);
  });
});
