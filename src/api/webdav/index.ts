import { DownloadTask, File, UploadTask, UploadType } from 'expo-file-system';
import { createClient, type FileStat } from 'webdav';
import type {
  TransferProgressCallback,
  WebDavBackupItem,
  WebDavConfig,
} from './types';

export const DEFAULT_WEBDAV_REMOTE_PATH = '/LNReader';

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const encodeUtf8Base64 = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    output += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    output +=
      i + 1 < bytes.length ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=';
    output += i + 2 < bytes.length ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return output;
};

export const normalizeWebDavUrl = (url: string): string =>
  url.trim().replace(/\/+$/, '');

export const normalizeRemotePath = (remotePath?: string): string => {
  const trimmed = (remotePath ?? '').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing.startsWith('/')
    ? withoutTrailing
    : `/${withoutTrailing}`;
};

export const joinWebDavPath = (dir: string, filename: string): string => {
  const normalizedDir = normalizeRemotePath(dir);
  const cleanFile = filename.replace(/^\/+/, '');
  return normalizedDir === '/'
    ? `/${cleanFile}`
    : `${normalizedDir}/${cleanFile}`;
};

const encodePathSegments = (remotePath: string): string =>
  normalizeRemotePath(remotePath)
    .split('/')
    .map((segment, index) => (index === 0 ? '' : encodeURIComponent(segment)))
    .join('/');

export const buildWebDavFileUrl = (
  baseUrl: string,
  remotePath: string,
): string => `${normalizeWebDavUrl(baseUrl)}${encodePathSegments(remotePath)}`;

export const buildWebDavAuthHeaders = (
  config: Pick<WebDavConfig, 'username' | 'password'>,
): Record<string, string> => {
  if (!config.username && !config.password) {
    return {};
  }
  return {
    Authorization: `Basic ${encodeUtf8Base64(
      `${config.username}:${config.password}`,
    )}`,
  };
};

const toFileUri = (path: string): string =>
  path.startsWith('file://') ? path : `file://${path}`;

const createWebDavClient = (config: WebDavConfig) => {
  const baseUrl = normalizeWebDavUrl(config.url);
  if (!baseUrl) {
    throw new Error('WebDAV server URL is required');
  }
  const options =
    config.username || config.password
      ? { username: config.username, password: config.password }
      : {};
  return createClient(baseUrl, options);
};

export const ensureBackupZipName = (name: string): string => {
  const trimmed = name.trim().replace(/[\\/]+/g, '_');
  return trimmed.toLowerCase().endsWith('.zip') ? trimmed : `${trimmed}.zip`;
};

export const testConnection = async (config: WebDavConfig): Promise<void> => {
  const client = createWebDavClient(config);
  const targetPath = normalizeRemotePath(config.remotePath);
  if (targetPath === '/') {
    await client.stat('/');
    return;
  }
  const dirExists = await client.exists(targetPath);
  if (!dirExists) {
    await client.stat('/');
  }
};

export const ensureDirectory = async (config: WebDavConfig): Promise<void> => {
  const targetPath = normalizeRemotePath(config.remotePath);
  if (targetPath === '/') {
    return;
  }
  const client = createWebDavClient(config);
  if (!(await client.exists(targetPath))) {
    await client.createDirectory(targetPath, { recursive: true });
  }
};

const parseTimestamp = (value?: string): number => {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

export const listBackups = async (
  config: WebDavConfig,
): Promise<WebDavBackupItem[]> => {
  const client = createWebDavClient(config);
  const targetPath = normalizeRemotePath(config.remotePath);
  let rawContents: FileStat[] | { data: FileStat[] };
  try {
    rawContents = await client.getDirectoryContents(targetPath);
  } catch (error: any) {
    if (error?.status === 404) {
      return [];
    }
    throw error;
  }
  const items: FileStat[] = Array.isArray(rawContents)
    ? rawContents
    : (rawContents as { data: FileStat[] }).data;
  return items
    .filter(
      item =>
        item.type === 'file' && item.basename.toLowerCase().endsWith('.zip'),
    )
    .map(item => ({
      name: item.basename,
      remotePath: item.filename,
      lastModified: item.lastmod || undefined,
      size: typeof item.size === 'number' ? item.size : undefined,
    }))
    .sort((a, b) => {
      const timeDiff =
        parseTimestamp(b.lastModified) - parseTimestamp(a.lastModified);
      return timeDiff !== 0 ? timeDiff : b.name.localeCompare(a.name);
    });
};

const putArchive = async (
  url: string,
  localZipPath: string,
  headers: Record<string, string>,
  onProgress?: TransferProgressCallback,
) => {
  const task = new UploadTask(new File(toFileUri(localZipPath)), url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: {
      ...headers,
      'Content-Type': 'application/zip',
    },
    onProgress: onProgress
      ? ({ bytesSent, totalBytes }) =>
          onProgress({ transferred: bytesSent, total: totalBytes })
      : undefined,
  });
  try {
    return await task.uploadAsync();
  } finally {
    task.release();
  }
};

export const uploadBackup = async (
  config: WebDavConfig,
  backupName: string,
  localZipPath: string,
  onProgress?: TransferProgressCallback,
): Promise<string> => {
  const filename = ensureBackupZipName(backupName);
  const remoteFilePath = joinWebDavPath(config.remotePath, filename);
  const url = buildWebDavFileUrl(config.url, remoteFilePath);
  const headers = buildWebDavAuthHeaders(config);

  let result = await putArchive(url, localZipPath, headers, onProgress);

  // Create the remote backup folder lazily on first upload rather than adding
  // a PROPFIND round-trip to every backup.
  if (result.status === 404 || result.status === 409) {
    await ensureDirectory(config);
    result = await putArchive(url, localZipPath, headers, onProgress);
  }

  if (result.status < 200 || result.status >= 300) {
    const snippet = result.body?.trim().slice(0, 200);
    throw new Error(
      snippet
        ? `WebDAV upload failed (${result.status}): ${snippet}`
        : `WebDAV upload failed (${result.status})`,
    );
  }

  return remoteFilePath;
};

export const downloadBackup = async (
  config: WebDavConfig,
  remotePath: string,
  destPath: string,
  onProgress?: TransferProgressCallback,
): Promise<void> => {
  const url = buildWebDavFileUrl(config.url, remotePath);
  const headers = buildWebDavAuthHeaders(config);
  const task = new DownloadTask(url, new File(toFileUri(destPath)), {
    headers,
    onProgress: onProgress
      ? ({ bytesWritten, totalBytes }) =>
          onProgress({ transferred: bytesWritten, total: totalBytes })
      : undefined,
  });
  try {
    const downloaded = await task.downloadAsync();
    if (!downloaded) {
      throw new Error('WebDAV download was interrupted');
    }
  } finally {
    task.release();
  }
};

export const deleteBackup = async (
  config: WebDavConfig,
  remotePath: string,
): Promise<void> => {
  const client = createWebDavClient(config);
  await client.deleteFile(normalizeRemotePath(remotePath));
};
