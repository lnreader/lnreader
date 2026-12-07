import { DownloadTask, File, UploadTask, UploadType } from 'expo-file-system';
import {
  deleteBackup,
  downloadBackup,
  listBackups,
  testConnection,
  uploadBackup,
} from '../index';
import type { S3Config } from '../types';
import { parseListObjectsV2Xml, parseS3ErrorXml } from '../xml';

const mockConfig: S3Config = {
  endpoint: 'https://r2.example.com',
  region: 'auto',
  bucket: 'lnreader-bucket',
  prefix: 'LNReader/',
  accessKeyId: 'test-key',
  secretAccessKey: 'test-secret',
  forcePathStyle: true,
};

describe('S3 XML parsers', () => {
  it('parses ListObjectsV2 XML including pagination tokens and XML entities', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
        <IsTruncated>true</IsTruncated>
        <NextContinuationToken>token-page-2</NextContinuationToken>
        <Contents>
          <Key>LNReader/novels &amp; chapters.zip</Key>
          <LastModified>2026-12-07T10:00:00.000Z</LastModified>
          <Size>1048576</Size>
        </Contents>
      </ListBucketResult>`;

    expect(parseListObjectsV2Xml(xml)).toEqual({
      entries: [
        {
          key: 'LNReader/novels & chapters.zip',
          lastModified: '2026-12-07T10:00:00.000Z',
          size: 1048576,
        },
      ],
      isTruncated: true,
      nextContinuationToken: 'token-page-2',
    });
  });

  it('parses S3 error XML', () => {
    const xml = `<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>`;
    expect(parseS3ErrorXml(xml)).toEqual({
      code: 'AccessDenied',
      message: 'Access Denied',
    });
  });
});

describe('S3 API client', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('tests connection using ListObjectsV2 max-keys=1 and surfaces S3 XML errors', async () => {
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
    } as Response);

    await expect(testConnection(mockConfig)).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('list-type=2&max-keys=1&prefix=LNReader%2F'),
      expect.objectContaining({ method: 'GET' }),
    );

    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () =>
        '<Error><Code>InvalidAccessKeyId</Code><Message>Bad key</Message></Error>',
    } as Response);

    await expect(testConnection(mockConfig)).rejects.toThrow(
      'S3 connection test failed (403): InvalidAccessKeyId - Bad key',
    );
  });

  it('paginates ListObjectsV2, filters non-zip files, and sorts newest first', async () => {
    jest
      .mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => `
          <ListBucketResult>
            <IsTruncated>true</IsTruncated>
            <NextContinuationToken>next-token</NextContinuationToken>
            <Contents>
              <Key>LNReader/older.zip</Key>
              <LastModified>2026-12-01T10:00:00.000Z</LastModified>
              <Size>100</Size>
            </Contents>
            <Contents>
              <Key>LNReader/readme.txt</Key>
              <LastModified>2026-12-07T10:00:00.000Z</LastModified>
              <Size>10</Size>
            </Contents>
          </ListBucketResult>`,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => `
          <ListBucketResult>
            <IsTruncated>false</IsTruncated>
            <Contents>
              <Key>LNReader/newer.zip</Key>
              <LastModified>2026-12-07T12:00:00.000Z</LastModified>
              <Size>200</Size>
            </Contents>
          </ListBucketResult>`,
      } as Response);

    const backups = await listBackups(mockConfig);
    expect(backups).toEqual([
      {
        name: 'newer.zip',
        key: 'LNReader/newer.zip',
        lastModified: '2026-12-07T12:00:00.000Z',
        size: 200,
      },
      {
        name: 'older.zip',
        key: 'LNReader/older.zip',
        lastModified: '2026-12-01T10:00:00.000Z',
        size: 100,
      },
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('hashes the archive natively and streams a signed PUT upload via UploadTask', async () => {
    const digestMock = jest.fn().mockResolvedValue('a'.repeat(64));
    jest.mocked(File).mockImplementation(function (this: any, uri: string) {
      this.uri = uri;
      this.digest = digestMock;
      return this;
    } as any);

    const uploadAsync = jest
      .fn()
      .mockResolvedValue({ status: 200, body: '', headers: {} });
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

    const key = await uploadBackup(
      mockConfig,
      'daily_backup',
      '/cache/BackupData-s3.zip',
    );

    expect(key).toBe('LNReader/daily_backup.zip');
    expect(digestMock).toHaveBeenCalledWith('SHA-256');
    expect(UploadTask).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///cache/BackupData-s3.zip' }),
      'https://r2.example.com/lnreader-bucket/LNReader/daily_backup.zip',
      expect.objectContaining({
        httpMethod: 'PUT',
        uploadType: UploadType.BINARY_CONTENT,
        headers: expect.objectContaining({
          'x-amz-content-sha256': 'a'.repeat(64),
          'content-type': 'application/zip',
          authorization: expect.stringContaining('AWS4-HMAC-SHA256'),
        }),
      }),
    );
    expect(release).toHaveBeenCalled();
  });

  it('downloads via signed DownloadTask and deletes via signed DELETE', async () => {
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
      'LNReader/daily.zip',
      '/cache/restore.zip',
    );
    expect(DownloadTask).toHaveBeenCalledWith(
      'https://r2.example.com/lnreader-bucket/LNReader/daily.zip',
      expect.objectContaining({ uri: 'file:///cache/restore.zip' }),
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: expect.stringContaining('AWS4-HMAC-SHA256'),
        }),
      }),
    );
    expect(release).toHaveBeenCalled();

    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      status: 204,
    } as Response);
    await deleteBackup(mockConfig, 'LNReader/daily.zip');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://r2.example.com/lnreader-bucket/LNReader/daily.zip',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
