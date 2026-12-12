import { DownloadTask, File, UploadTask, UploadType } from 'expo-file-system';
import { createClient, type FileStat } from 'webdav';
import { getString } from '@i18n/translations';
import type {
  TransferProgressCallback,
  WebDavBackupItem,
  WebDavConfig,
} from './types';

export const DEFAULT_WEBDAV_REMOTE_PATH = '/LNReader';

const encodeUtf8Base64 = (value: string): string =>
  btoa(
    Array.from(new TextEncoder().encode(value), byte =>
      String.fromCharCode(byte),
    ).join(''),
  );

export const normalizeWebDavUrl = (url: string): string => {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return '';
  }
  const withScheme = /^[a-z][a-z\d+\-.]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('WebDAV server URL must use http:// or https://');
  }
  return withScheme;
};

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
  let progressError: unknown;
  const task = new UploadTask(new File(toFileUri(localZipPath)), url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: {
      ...headers,
      'Content-Type': 'application/zip',
      // Create-only: never silently replace an existing archive with the same name.
      'If-None-Match': '*',
    },
    onProgress: onProgress
      ? ({ bytesSent, totalBytes }) => {
          try {
            onProgress({ transferred: bytesSent, total: totalBytes });
          } catch (err) {
            progressError = err;
            task.cancel();
          }
        }
      : undefined,
  });
  try {
    const result = await task.uploadAsync();
    if (progressError !== undefined) {
      throw progressError;
    }
    return result;
  } catch (err) {
    if (progressError !== undefined) {
      throw progressError;
    }
    throw err;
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

  if (result.status === 412) {
    throw new Error(
      getString('backupScreen.backupAlreadyExists', { name: filename }),
    );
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
  let progressError: unknown;
  const task = new DownloadTask(url, new File(toFileUri(destPath)), {
    headers,
    onProgress: onProgress
      ? ({ bytesWritten, totalBytes }) => {
          try {
            onProgress({ transferred: bytesWritten, total: totalBytes });
          } catch (err) {
            progressError = err;
            task.cancel();
          }
        }
      : undefined,
  });
  try {
    const downloaded = await task.downloadAsync();
    if (progressError !== undefined) {
      throw progressError;
    }
    if (!downloaded) {
      throw new Error('WebDAV download was interrupted');
    }
  } catch (err) {
    if (progressError !== undefined) {
      throw progressError;
    }
    throw err;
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
