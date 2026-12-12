import { DownloadTask, File, UploadTask, UploadType } from 'expo-file-system';
import { getString } from '@i18n/translations';
import { signS3Request } from './signer';
import { parseListObjectsV2Xml, parseS3ErrorXml } from './xml';
import type {
  S3BackupItem,
  S3Config,
  S3TransferProgressCallback,
} from './types';

export const DEFAULT_S3_PREFIX = 'LNReader/';
export const DEFAULT_S3_REGION = 'us-east-1';

export const normalizeS3Prefix = (prefix?: string): string => {
  const trimmed = (prefix ?? '').trim().replace(/^\/+/, '');
  if (!trimmed) {
    return '';
  }
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
};

export const ensureS3BackupZipName = (name: string): string => {
  const trimmed = name.trim().replace(/[\\/]+/g, '_');
  return trimmed.toLowerCase().endsWith('.zip') ? trimmed : `${trimmed}.zip`;
};

const toFileUri = (path: string): string =>
  path.startsWith('file://') ? path : `file://${path}`;

const formatS3Error = (
  action: string,
  status: number,
  responseText?: string,
): Error => {
  if (responseText) {
    const parsed = parseS3ErrorXml(responseText);
    if (parsed.code && parsed.message) {
      return new Error(
        `S3 ${action} failed (${status}): ${parsed.code} - ${parsed.message}`,
      );
    }
    if (parsed.code || parsed.message) {
      return new Error(
        `S3 ${action} failed (${status}): ${parsed.code ?? parsed.message}`,
      );
    }
  }
  return new Error(`S3 ${action} failed (${status})`);
};

// 412 is the conditional-write rejection; 409 ConditionalRequestConflict is
// returned when a concurrent conditional write to the same key wins the race.
const isObjectExistsResponse = (status: number, body?: string): boolean =>
  status === 412 ||
  (status === 409 &&
    !!body &&
    parseS3ErrorXml(body).code === 'ConditionalRequestConflict');

const parseTimestamp = (value?: string): number => {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

export const testConnection = async (config: S3Config): Promise<void> => {
  const prefix = normalizeS3Prefix(config.prefix);
  const query: Record<string, string> = {
    'list-type': '2',
    'max-keys': '1',
  };
  if (prefix) {
    query.prefix = prefix;
  }
  const signed = await signS3Request({
    config,
    method: 'GET',
    query,
  });
  const res = await fetch(signed.url, {
    method: 'GET',
    headers: signed.headers,
  });
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    throw formatS3Error('connection test', res.status, body);
  }
  parseListObjectsV2Xml(body);
};

export const listBackups = async (
  config: S3Config,
): Promise<S3BackupItem[]> => {
  const prefix = normalizeS3Prefix(config.prefix);
  const backups: S3BackupItem[] = [];
  let continuationToken: string | undefined;
  const seenTokens = new Set<string>();

  do {
    const query: Record<string, string> = {
      'list-type': '2',
      delimiter: '/',
    };
    if (prefix) {
      query.prefix = prefix;
    }
    if (continuationToken) {
      query['continuation-token'] = continuationToken;
    }

    const signed = await signS3Request({
      config,
      method: 'GET',
      query,
    });
    const res = await fetch(signed.url, {
      method: 'GET',
      headers: signed.headers,
    });
    const xml = await res.text();
    if (!res.ok) {
      throw formatS3Error('list', res.status, xml);
    }

    const page = parseListObjectsV2Xml(xml);
    for (const entry of page.entries) {
      if (!entry.key.toLowerCase().endsWith('.zip')) {
        continue;
      }
      const relativeName =
        prefix && entry.key.startsWith(prefix)
          ? entry.key.slice(prefix.length)
          : entry.key;
      const baseName = relativeName.split('/').pop() || relativeName;
      backups.push({
        name: baseName,
        key: entry.key,
        lastModified: entry.lastModified,
        size: entry.size,
      });
    }

    const nextToken = page.isTruncated ? page.nextContinuationToken : undefined;
    if (nextToken && !seenTokens.has(nextToken)) {
      seenTokens.add(nextToken);
      continuationToken = nextToken;
    } else {
      continuationToken = undefined;
    }
  } while (continuationToken);

  return backups.sort((a, b) => {
    const timeDiff =
      parseTimestamp(b.lastModified) - parseTimestamp(a.lastModified);
    return timeDiff !== 0 ? timeDiff : b.name.localeCompare(a.name);
  });
};

export const uploadBackup = async (
  config: S3Config,
  backupName: string,
  localZipPath: string,
  onProgress?: S3TransferProgressCallback,
): Promise<string> => {
  const filename = ensureS3BackupZipName(backupName);
  const key = `${normalizeS3Prefix(config.prefix)}${filename}`;
  const file = new File(toFileUri(localZipPath));
  const payloadHash = await file.digest('SHA-256');

  const signed = await signS3Request({
    config,
    method: 'PUT',
    objectKey: key,
    payloadHash,
    headers: {
      'content-type': 'application/zip',
      // Create-only: never silently replace an existing archive with the same name.
      'if-none-match': '*',
    },
  });

  let progressError: unknown;
  const task = new UploadTask(file, signed.url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: signed.headers,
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
    if (isObjectExistsResponse(result.status, result.body)) {
      throw new Error(
        getString('backupScreen.backupAlreadyExists', { name: filename }),
      );
    }
    if (result.status < 200 || result.status >= 300) {
      throw formatS3Error('upload', result.status, result.body);
    }
    return key;
  } catch (err) {
    if (progressError !== undefined) {
      throw progressError;
    }
    throw err;
  } finally {
    task.release();
  }
};

export const downloadBackup = async (
  config: S3Config,
  objectKey: string,
  destPath: string,
  onProgress?: S3TransferProgressCallback,
): Promise<void> => {
  const signed = await signS3Request({
    config,
    method: 'GET',
    objectKey,
  });

  let progressError: unknown;
  const task = new DownloadTask(signed.url, new File(toFileUri(destPath)), {
    headers: signed.headers,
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
      throw new Error('S3 download was interrupted');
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
  config: S3Config,
  objectKey: string,
): Promise<void> => {
  const signed = await signS3Request({
    config,
    method: 'DELETE',
    objectKey,
  });
  const res = await fetch(signed.url, {
    method: 'DELETE',
    headers: signed.headers,
  });
  if (!res.ok && res.status !== 204) {
    const body = await res.text().catch(() => '');
    throw formatS3Error('delete', res.status, body);
  }
};
