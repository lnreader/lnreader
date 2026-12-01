import { EncodingType, StorageAccessFramework } from 'expo-file-system/legacy';

import NativeFile from '@modules/native-file';
import { downloadFile } from '@plugins/helpers/fetch';
import type { ImageRequestInit } from '@plugins/types';

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'];

const mimeTypeFor = (extension: string) =>
  `image/${extension === 'jpg' ? 'jpeg' : extension}`;

const extensionFromUri = (uri: string) => {
  const dataMatch = uri.match(/^data:image\/([a-z0-9+.-]+)[;,]/i);
  if (dataMatch) {
    const subtype = dataMatch[1].toLowerCase();
    return subtype === 'jpeg' ? 'jpg' : subtype;
  }
  const raw = uri.split(/[?#]/)[0].split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTENSIONS.includes(raw) ? raw : 'png';
};

export const sanitizeFileName = (name: string) =>
  name.replace(/[^a-zA-Z0-9]/g, '_');

/**
 * Asks for a folder and writes the image at `uri` into it as
 * `<baseName>.<ext>`. Handles remote URLs, local paths (with or without a
 * `file://` scheme) and base64 `data:` URIs.
 *
 * @returns `false` when the user did not grant a folder.
 */
export const saveImage = async ({
  uri,
  baseName,
  requestInit,
}: {
  uri: string;
  baseName: string;
  requestInit?: ImageRequestInit;
}): Promise<boolean> => {
  const permissions =
    await StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permissions.granted) {
    return false;
  }

  const extension = extensionFromUri(uri);
  const fileName = `${baseName}.${extension}`;
  const destination = await StorageAccessFramework.createFileAsync(
    permissions.directoryUri,
    fileName,
    mimeTypeFor(extension),
  );

  if (uri.startsWith('data:')) {
    const base64 = uri.slice(uri.indexOf(',') + 1);
    await StorageAccessFramework.writeAsStringAsync(destination, base64, {
      encoding: EncodingType.Base64,
    });
    return true;
  }

  if (/^https?:/i.test(uri)) {
    const tempUri = `${NativeFile.ExternalCachesDirectoryPath}/${fileName}`;
    try {
      // `downloadFile` merges default headers into the init it is given.
      await downloadFile(
        uri,
        tempUri,
        requestInit && { ...requestInit, headers: { ...requestInit.headers } },
      );
      await NativeFile.copyFile(tempUri, destination);
    } finally {
      await NativeFile.unlink(tempUri).catch(() => undefined);
    }
    return true;
  }

  await NativeFile.copyFile(uri, destination);
  return true;
};
