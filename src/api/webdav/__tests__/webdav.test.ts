import { DownloadTask, UploadTask, UploadType } from 'expo-file-system';
import { createClient } from 'webdav';
import {
  buildWebDavAuthHeaders,
  buildWebDavFileUrl,
  deleteBackup,
  downloadBackup,
  listBackups,
  normalizeRemotePath,
  normalizeWebDavUrl,
  testConnection,
  uploadBackup,
} from '../index';
import type { WebDavConfig } from '../types';

jest.mock('webdav', () => ({
  createClient: jest.fn(),
}));

const mockConfig: WebDavConfig = {
  url: 'https://cloud.example.com/remote.php/dav/files/alice/',
  remotePath: 'LNReader/',
  username: 'alice',
  password: 'p@ssword✓',
};

describe('WebDAV helpers', () => {
  it('normalizes remote paths, server URLs, and percent-encodes file URLs', () => {
    expect(normalizeRemotePath('')).toBe('/');
    expect(normalizeRemotePath('LNReader/')).toBe('/LNReader');
    expect(normalizeWebDavUrl('cloud.example.com/dav/')).toBe(
      'https://cloud.example.com/dav',
    );
    expect(() => normalizeWebDavUrl('ftp://cloud.example.com/dav')).toThrow(
      'WebDAV server URL must use http:// or https://',
    );
    expect(
      buildWebDavFileUrl(mockConfig.url, '/LNReader/my backup 2026.zip'),
    ).toBe(
      'https://cloud.example.com/remote.php/dav/files/alice/LNReader/my%20backup%202026.zip',
    );
  });

  it('encodes UTF-8 Basic auth headers and omits headers when anonymous', () => {
    const headers = buildWebDavAuthHeaders(mockConfig);
    const expected = `Basic ${Buffer.from('alice:p@ssword✓', 'utf8').toString('base64')}`;
    expect(headers).toEqual({ Authorization: expected });
    expect(buildWebDavAuthHeaders({ username: '', password: '' })).toEqual({});
  });
});

describe('WebDAV API client', () => {
  const mockClient = {
    stat: jest.fn(),
    exists: jest.fn(),
    createDirectory: jest.fn(),
    getDirectoryContents: jest.fn(),
    deleteFile: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createClient).mockReturnValue(mockClient as any);
  });

  it('tests connection with one PROPFIND when folder exists, and checks root when 404', async () => {
    mockClient.exists.mockResolvedValueOnce(true);
    await testConnection(mockConfig);
    expect(mockClient.exists).toHaveBeenCalledWith('/LNReader');
    expect(mockClient.stat).not.toHaveBeenCalled();

    mockClient.exists.mockResolvedValueOnce(false);
    mockClient.stat.mockResolvedValueOnce({ type: 'directory' });
    await testConnection(mockConfig);
    expect(mockClient.stat).toHaveBeenCalledWith('/');
  });

  it('lists only .zip files sorted newest first, and treats 404 folder as empty', async () => {
    mockClient.getDirectoryContents.mockResolvedValueOnce([
      {
        type: 'directory',
        basename: 'subdir',
        filename: '/LNReader/subdir',
        lastmod: '2026-12-07T00:00:00Z',
        size: 0,
      },
      {
        type: 'file',
        basename: 'old.zip',
        filename: '/LNReader/old.zip',
        lastmod: '2026-12-01T10:00:00Z',
        size: 100,
      },
      {
        type: 'file',
        basename: 'notes.txt',
        filename: '/LNReader/notes.txt',
        lastmod: '2026-12-07T10:00:00Z',
        size: 20,
      },
      {
        type: 'file',
        basename: 'new.zip',
        filename: '/LNReader/new.zip',
        lastmod: '2026-12-07T12:00:00Z',
        size: 250,
      },
    ]);

    const items = await listBackups(mockConfig);
    expect(items).toEqual([
      {
        name: 'new.zip',
        remotePath: '/LNReader/new.zip',
        lastModified: '2026-12-07T12:00:00Z',
        size: 250,
      },
      {
        name: 'old.zip',
        remotePath: '/LNReader/old.zip',
        lastModified: '2026-12-01T10:00:00Z',
        size: 100,
      },
    ]);

    mockClient.getDirectoryContents.mockRejectedValueOnce({ status: 404 });
    expect(await listBackups(mockConfig)).toEqual([]);
  });

  it('uploads directly via PUT and lazily creates directory only on 404/409', async () => {
    const uploadAsync = jest
      .fn()
      .mockResolvedValueOnce({ status: 409, body: 'Conflict', headers: {} })
      .mockResolvedValueOnce({ status: 201, body: '', headers: {} });
    const release = jest.fn();
    jest.mocked(UploadTask).mockImplementation(function (
      this: any,
      file: any,
      url: any,
      opts: any,
    ) {
      this.file = file;
      this.url = url;
      this.options = opts;
      this.uploadAsync = uploadAsync;
      this.release = release;
      return this;
    } as any);
    mockClient.exists.mockResolvedValueOnce(false);
    mockClient.createDirectory.mockResolvedValueOnce(undefined);

    const remotePath = await uploadBackup(
      mockConfig,
      'backup_1',
      '/cache/BackupData-webdav.zip',
    );

    expect(remotePath).toBe('/LNReader/backup_1.zip');
    expect(mockClient.createDirectory).toHaveBeenCalledWith('/LNReader', {
      recursive: true,
    });
    expect(UploadTask).toHaveBeenCalledTimes(2);
    expect(UploadTask).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///cache/BackupData-webdav.zip' }),
      'https://cloud.example.com/remote.php/dav/files/alice/LNReader/backup_1.zip',
      expect.objectContaining({
        httpMethod: 'PUT',
        uploadType: UploadType.BINARY_CONTENT,
        headers: expect.objectContaining({ 'If-None-Match': '*' }),
      }),
    );
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('rejects uploads that would overwrite an existing file', async () => {
    jest.mocked(UploadTask).mockImplementation(function (this: any) {
      this.uploadAsync = jest
        .fn()
        .mockResolvedValue({ status: 412, body: '', headers: {} });
      this.release = jest.fn();
      return this;
    } as any);

    await expect(
      uploadBackup(mockConfig, 'backup_1', '/cache/BackupData-webdav.zip'),
    ).rejects.toThrow('A backup named backup_1.zip already exists');
    expect(UploadTask).toHaveBeenCalledTimes(1);
    expect(mockClient.createDirectory).not.toHaveBeenCalled();
  });

  it('downloads via DownloadTask and deletes via webdav client', async () => {
    const downloadAsync = jest
      .fn()
      .mockResolvedValue({ uri: 'file:///dest.zip' });
    const release = jest.fn();
    jest.mocked(DownloadTask).mockImplementation(function (
      this: any,
      url: any,
      dest: any,
      opts: any,
    ) {
      this.url = url;
      this.destination = dest;
      this.options = opts;
      this.downloadAsync = downloadAsync;
      this.release = release;
      return this;
    } as any);

    await downloadBackup(
      mockConfig,
      '/LNReader/backup_1.zip',
      '/cache/out.zip',
    );
    expect(DownloadTask).toHaveBeenCalledWith(
      'https://cloud.example.com/remote.php/dav/files/alice/LNReader/backup_1.zip',
      expect.objectContaining({ uri: 'file:///cache/out.zip' }),
      expect.objectContaining({
        headers: buildWebDavAuthHeaders(mockConfig),
      }),
    );
    expect(release).toHaveBeenCalled();

    await deleteBackup(mockConfig, '/LNReader/backup_1.zip');
    expect(mockClient.deleteFile).toHaveBeenCalledWith(
      '/LNReader/backup_1.zip',
    );
  });

  it('cancels UploadTask and rethrows when onProgress throws an interruption', async () => {
    const cancel = jest.fn();
    const release = jest.fn();
    jest.mocked(UploadTask).mockImplementation(function (
      this: any,
      _file: any,
      _url: any,
      opts: any,
    ) {
      this.cancel = cancel;
      this.release = release;
      this.uploadAsync = jest.fn().mockImplementation(async () => {
        opts.onProgress?.({ bytesSent: 25, totalBytes: 100 });
        throw new Error('UploadCancelledException');
      });
      return this;
    } as any);

    await expect(
      uploadBackup(mockConfig, 'backup_1', '/cache/in.zip', () => {
        throw new Error('Background task cancel');
      }),
    ).rejects.toThrow('Background task cancel');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
