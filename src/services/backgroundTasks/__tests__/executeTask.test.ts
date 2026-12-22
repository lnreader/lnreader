import { APP_SETTINGS } from '@hooks/persisted/useSettings';
import { getMMKVObject, setMMKVObject } from '@utils/mmkv/mmkv';
import { createBackup } from '@services/backup/local';
import { createS3Backup, s3Restore } from '@services/backup/s3';
import { createWebDavBackup, webDavRestore } from '@services/backup/webdav';
import type { BackupOptions } from '@services/backup/options';
import { translateNovel } from '@services/translate/translateNovel';
import { executeBackgroundTask } from '../executeTask';

jest.mock('@services/backup/local', () => ({
  createBackup: jest.fn(),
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
jest.mock('@services/translate/translateNovel', () => ({
  translateNovel: jest.fn(),
}));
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

it('dispatches novel translation with the chapter selection and task context', async () => {
  const data = { novelId: 4, novelName: 'Novel', chapterIds: [1, 3] };
  await executeBackgroundTask(
    { name: 'TRANSLATE_NOVEL', data },
    updateProgress,
    jest.fn(),
    context,
  );
  expect(translateNovel).toHaveBeenCalledWith(data, updateProgress, context);
});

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

  it('uses the archive builder defaults for an existing automatic backup schedule', async () => {
    const data = { automatic: true, destinationUri };
    await executeBackgroundTask(
      { name: 'LOCAL_BACKUP', data },
      updateProgress,
      jest.fn(),
      context,
    );

    expect(createBackup).toHaveBeenCalledWith(
      { ...data, options: undefined },
      updateProgress,
    );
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
