import { PATH_SEPARATOR } from '@api/constants';
import NativeZipArchive from '@modules/native-zip-archive';
import { fetchTimeout } from '@utils/fetch/fetch';

const commonHeaders = {
  'Connection': 'keep-alive',
  'Accept':
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
};

/**
 * The server uses the decoded folder name as a directory name, and Windows
 * hosts reject "?" in one, so refuse it before the upload starts.
 */
export const isValidBackupName = (backupName: string) =>
  !backupName.includes('?');

function normalizeHost(host: string): string {
  return host.trim().replace(/\/+$/, '');
}

export const upload = (
  host: string,
  backupFolder: string,
  filename: string,
  sourceDirPath: string,
) => {
  if (!isValidBackupName(backupFolder)) {
    return Promise.reject(
      new Error(`Invalid backup folder name: ${backupFolder}`),
    );
  }
  const url = `${normalizeHost(host)}/upload/${encodeURIComponent(backupFolder)}${PATH_SEPARATOR}${encodeURIComponent(filename)}`;
  return NativeZipArchive.remoteZip(sourceDirPath, url, {});
};

export const list = async (host: string): Promise<string[]> => {
  const url = `${normalizeHost(host)}/list`;
  const res = await fetchTimeout(url, { headers: commonHeaders });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
};

export const download = async (
  host: string,
  backupFolder: string,
  filename: string,
  distDirPath: string,
) => {
  const url = `${normalizeHost(host)}/download/${encodeURIComponent(backupFolder)}${PATH_SEPARATOR}${encodeURIComponent(filename)}`;
  return NativeZipArchive.remoteUnzip(distDirPath, url, {});
};
