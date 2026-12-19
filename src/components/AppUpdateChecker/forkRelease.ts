import DeviceInfo from 'react-native-device-info';
import * as Linking from 'expo-linking';

import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';

import { expo } from '../../../app.json';

const extra: Record<string, unknown> = expo.extra;
const repository = extra.translationUpdateRepo;
export const FORK_REPOSITORY =
  typeof repository === 'string' && /^[\w-]+\/[\w.-]+$/.test(repository)
    ? repository
    : undefined;
export const FORK_URL = 'https://github.com/' + FORK_REPOSITORY;
export const RELEASES_URL = FORK_URL + '/releases/latest';
const API_URL =
  'https://api.github.com/repos/' + FORK_REPOSITORY + '/releases/latest';
const APK_NAME = 'LNReader-translation.apk';

interface GithubRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: {
    name?: string;
    browser_download_url?: string;
    state?: string;
    size?: number;
  }[];
}

export interface AppRelease {
  tag_name: string;
  name: string;
  body: string;
  downloadUrl: string;
}

export async function openApk(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    showToast(getString('aboutScreen.updateOpenFailed'));
  }
}

// Each fork tag contains the same versionCode as its signed universal APK.
// Upstream semver is not a build identifier for this distribution.
async function fetchForkUpdate(): Promise<AppRelease | null> {
  if (!FORK_REPOSITORY) throw new Error('No translation release channel');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Release check failed');
    const data: GithubRelease = await response.json();
    const tag = data?.tag_name;
    const match =
      typeof tag === 'string' && /^translation-([1-9]\d{0,9})$/.exec(tag);
    const installed = Number(DeviceInfo.getBuildNumber());
    if (
      !tag ||
      !match ||
      data.draft ||
      data.prerelease ||
      !Number.isSafeInteger(installed) ||
      installed <= 0 ||
      Number(match[1]) > 2100000000
    ) {
      throw new Error('Invalid translation release');
    }
    const downloadUrl = FORK_URL + '/releases/download/' + tag + '/' + APK_NAME;
    if (
      !Array.isArray(data.assets) ||
      !data.assets.some(
        asset =>
          asset?.name === APK_NAME &&
          asset.browser_download_url === downloadUrl &&
          asset.state === 'uploaded' &&
          Number(asset.size) > 0,
      )
    ) {
      throw new Error('Fork APK unavailable');
    }
    if (Number(match[1]) <= installed) return null;
    return {
      tag_name: tag,
      name:
        typeof data.name === 'string' && data.name.trim()
          ? data.name
          : 'LNReader Translation ' + match[1],
      body: typeof data.body === 'string' ? data.body : '',
      downloadUrl,
    };
  } finally {
    clearTimeout(timeout);
  }
}

let pending: Promise<AppRelease | null> | undefined;

export function checkForForkUpdate() {
  // The About screen and the automatic check may run at the same time.
  pending ??= fetchForkUpdate().finally(() => {
    pending = undefined;
  });
  return pending;
}
