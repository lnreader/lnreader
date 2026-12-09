import * as webDavApi from '@api/webdav';
import * as s3Api from '@api/s3';
import { getWebDavConfig } from '@hooks/persisted/useWebDavBackup';
import { getS3Config } from '@hooks/persisted/useS3Backup';
import NativeFile from '@modules/native-file';
import { packageBackupToArchive, restoreFromArchiveFile } from '../archive';
import { createWebDavBackup, webDavRestore } from '../webdav';
import { createS3Backup, s3Restore } from '../s3';

jest.mock('@api/webdav', () => ({
  uploadBackup: jest.fn(),
  downloadBackup: jest.fn(),
}));

jest.mock('@api/s3', () => ({
  uploadBackup: jest.fn(),
  downloadBackup: jest.fn(),
}));

jest.mock('@hooks/persisted/useWebDavBackup', () => ({
  WEBDAV_BACKUP_CONFIG: 'WEBDAV_BACKUP_CONFIG',
  getWebDavConfig: jest.fn(),
}));

jest.mock('@hooks/persisted/useS3Backup', () => ({
  S3_BACKUP_CONFIG: 'S3_BACKUP_CONFIG',
  getS3Config: jest.fn(),
}));

jest.mock('../archive', () => ({
  packageBackupToArchive: jest.fn(),
  restoreFromArchiveFile: jest.fn(),
}));

jest.mock('../backupResult', () => ({
  getBackupCompletionText: jest.fn(() => 'Backup created'),
}));

jest.mock('../utils', () => ({
  CACHE_DIR_PATH: '/cache/BackupData',
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

describe('WebDAV backup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest.mocked(NativeFile.unlink).mockResolvedValue(undefined);
  });

  it('packages, uploads, and cleans up temp archive', async () => {
    const config = {
      url: 'https://dav.example.com',
      remotePath: '/LNReader',
      username: 'u',
      password: 'p',
      configVersion: 10,
    };
    jest.mocked(getWebDavConfig).mockResolvedValue(config);
    jest.mocked(packageBackupToArchive).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest
      .mocked(webDavApi.uploadBackup)
      .mockResolvedValue('/LNReader/my-backup.zip');

    await createWebDavBackup({ backupName: 'my-backup', configVersion: 10 });

    expect(packageBackupToArchive).toHaveBeenCalledWith(
      '/internal-cache/BackupData-webdav.zip',
      undefined,
      undefined,
    );
    expect(webDavApi.uploadBackup).toHaveBeenCalledWith(
      config,
      'my-backup',
      '/internal-cache/BackupData-webdav.zip',
      expect.any(Function),
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/internal-cache/BackupData-webdav.zip',
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith('/cache/BackupData');
  });

  it('cleans up temp archive even when upload fails', async () => {
    jest.mocked(getWebDavConfig).mockResolvedValue({
      url: 'https://dav.example.com',
      remotePath: '/LNReader',
      username: '',
      password: '',
      configVersion: 10,
    });
    jest.mocked(packageBackupToArchive).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest
      .mocked(webDavApi.uploadBackup)
      .mockRejectedValue(new Error('Network down'));

    await expect(
      createWebDavBackup({ backupName: 'my-backup', configVersion: 10 }),
    ).rejects.toThrow('Network down');

    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/internal-cache/BackupData-webdav.zip',
    );
  });

  it('downloads and restores via shared archive pipeline', async () => {
    const config = {
      url: 'https://dav.example.com',
      remotePath: '/LNReader',
      username: 'u',
      password: 'p',
      configVersion: 10,
    };
    jest.mocked(getWebDavConfig).mockResolvedValue(config);
    jest.mocked(webDavApi.downloadBackup).mockResolvedValue(undefined);
    jest.mocked(restoreFromArchiveFile).mockResolvedValue('Restored');

    await webDavRestore({
      remotePath: '/LNReader/backup.zip',
      configVersion: 10,
    });

    expect(webDavApi.downloadBackup).toHaveBeenCalledWith(
      config,
      '/LNReader/backup.zip',
      '/internal-cache/BackupData-webdav-restore.zip',
      expect.any(Function),
    );
    expect(restoreFromArchiveFile).toHaveBeenCalledWith(
      '/internal-cache/BackupData-webdav-restore.zip',
      undefined,
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/internal-cache/BackupData-webdav-restore.zip',
    );
  });

  it('rejects queued WebDAV restore if configuration changed', async () => {
    jest.mocked(getWebDavConfig).mockResolvedValue({
      url: 'https://other.example.com',
      remotePath: '/LNReader',
      username: 'u',
      password: 'p',
      configVersion: 20,
    });

    await expect(
      webDavRestore({ remotePath: '/LNReader/backup.zip', configVersion: 10 }),
    ).rejects.toThrow('backupScreen.webdav.configurationChanged');
    expect(webDavApi.downloadBackup).not.toHaveBeenCalled();
    expect(restoreFromArchiveFile).not.toHaveBeenCalled();
  });
});

describe('S3 backup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest.mocked(NativeFile.unlink).mockResolvedValue(undefined);
  });

  it('throws when S3 is not configured', async () => {
    jest.mocked(getS3Config).mockResolvedValue(null);
    await expect(
      createS3Backup({ backupName: 'test', configVersion: 1 }),
    ).rejects.toThrow('backupScreen.s3.notConfigured');
  });

  it('packages, uploads, and cleans up temp archive', async () => {
    const config = {
      endpoint: 'https://r2.example.com',
      region: 'auto',
      bucket: 'backups',
      prefix: 'LNReader/',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
      configVersion: 10,
    };
    jest.mocked(getS3Config).mockResolvedValue(config);
    jest.mocked(packageBackupToArchive).mockResolvedValue({
      failedNovelCount: 0,
      failedSectionCount: 0,
    });
    jest.mocked(s3Api.uploadBackup).mockResolvedValue('LNReader/my-backup.zip');

    await createS3Backup({ backupName: 'my-backup', configVersion: 10 });

    expect(s3Api.uploadBackup).toHaveBeenCalledWith(
      config,
      'my-backup',
      '/internal-cache/BackupData-s3.zip',
      expect.any(Function),
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/internal-cache/BackupData-s3.zip',
    );
  });

  it('downloads and restores via shared archive pipeline', async () => {
    const config = {
      endpoint: 'https://r2.example.com',
      region: 'auto',
      bucket: 'backups',
      prefix: 'LNReader/',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
      configVersion: 10,
    };
    jest.mocked(getS3Config).mockResolvedValue(config);
    jest.mocked(s3Api.downloadBackup).mockResolvedValue(undefined);
    jest.mocked(restoreFromArchiveFile).mockResolvedValue('Restored');

    await s3Restore({ objectKey: 'LNReader/backup.zip', configVersion: 10 });

    expect(s3Api.downloadBackup).toHaveBeenCalledWith(
      config,
      'LNReader/backup.zip',
      '/internal-cache/BackupData-s3-restore.zip',
      expect.any(Function),
    );
    expect(restoreFromArchiveFile).toHaveBeenCalledWith(
      '/internal-cache/BackupData-s3-restore.zip',
      undefined,
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/internal-cache/BackupData-s3-restore.zip',
    );
  });

  it('rejects queued S3 backup if configuration changed', async () => {
    jest.mocked(getS3Config).mockResolvedValue({
      endpoint: 'https://other.example.com',
      region: 'auto',
      bucket: 'other-bucket',
      prefix: 'LNReader/',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
      configVersion: 20,
    });

    await expect(
      createS3Backup({ backupName: 'my-backup', configVersion: 10 }),
    ).rejects.toThrow('backupScreen.s3.configurationChanged');
    expect(packageBackupToArchive).not.toHaveBeenCalled();
    expect(s3Api.uploadBackup).not.toHaveBeenCalled();
  });
});
