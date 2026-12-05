import {
  readAsStringAsync,
  StorageAccessFramework,
} from 'expo-file-system/legacy';

import NativeFile from '@modules/native-file';
import { downloadFile } from '@plugins/helpers/fetch';
import { saveImage, sniffImageExtension } from '../saveImage';

jest.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
  readAsStringAsync: jest.fn(),
  StorageAccessFramework: {
    requestDirectoryPermissionsAsync: jest.fn(),
    createFileAsync: jest.fn(),
    writeAsStringAsync: jest.fn(),
  },
}));

jest.mock('@plugins/helpers/fetch', () => ({
  downloadFile: jest.fn(),
}));

const saf = StorageAccessFramework as jest.Mocked<
  typeof StorageAccessFramework
>;
const mockedReadAsString = readAsStringAsync as jest.MockedFunction<
  typeof readAsStringAsync
>;
const mockedNativeFile = NativeFile as jest.Mocked<typeof NativeFile>;
const mockedDownloadFile = downloadFile as jest.MockedFunction<
  typeof downloadFile
>;

const JPEG_HEADER = '/9j/4AAQSkZJRg==';
const WEBP_HEADER = 'UklGRiQAAABXRUJQVlA4IA==';

beforeEach(() => {
  jest.clearAllMocks();
  saf.requestDirectoryPermissionsAsync.mockResolvedValue({
    granted: true,
    directoryUri: 'content://folder',
  });
  saf.createFileAsync.mockImplementation(async (_dir, name) => {
    return `content://folder/${name}`;
  });
  mockedReadAsString.mockResolvedValue('');
  mockedNativeFile.unlink.mockResolvedValue(undefined);
});

describe('sniffImageExtension', () => {
  const bytes = (text: string) => [...text].map(char => char.charCodeAt(0));

  it.each([
    [[0x89, ...bytes('PNG\r\n')], 'png'],
    [[0xff, 0xd8, 0xff, 0xe0], 'jpg'],
    [bytes('GIF89a'), 'gif'],
    [bytes('RIFF\0\0\0\0WEBPVP8 '), 'webp'],
    [bytes('\0\0\0\x1cftypavif'), 'avif'],
    [bytes('<?xml version="1.0"?>\n<svg xmlns="">'), 'svg'],
    [bytes('plain text'), undefined],
  ])('detects %#', (header, extension) => {
    expect(sniffImageExtension(header)).toBe(extension);
  });
});

describe('saveImage', () => {
  it('writes nothing when no folder is granted', async () => {
    saf.requestDirectoryPermissionsAsync.mockResolvedValue({ granted: false });

    await expect(
      saveImage({ uri: 'https://site/a.jpg', baseName: 'img' }),
    ).resolves.toBe(false);
    expect(saf.createFileAsync).not.toHaveBeenCalled();
  });

  it('downloads remote images with the plugin headers and cleans up', async () => {
    const requestInit = { headers: { Referer: 'https://site/' } };
    mockedReadAsString.mockResolvedValue(WEBP_HEADER);

    await expect(
      saveImage({
        uri: 'https://site/pics/a.jpg?w=200',
        baseName: 'img',
        requestInit,
      }),
    ).resolves.toBe(true);

    expect(mockedDownloadFile).toHaveBeenCalledWith(
      'https://site/pics/a.jpg?w=200',
      '/mock/caches/img.download',
      { headers: { Referer: 'https://site/' } },
    );
    expect(mockedDownloadFile.mock.calls[0][2]).not.toBe(requestInit);
    // The served bytes win over the extension in the URL.
    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.webp',
      'image/webp',
    );
    expect(mockedNativeFile.copyFile).toHaveBeenCalledWith(
      '/mock/caches/img.download',
      'content://folder/img.webp',
    );
    expect(mockedNativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/img.download',
    );
  });

  it('decodes base64 data URIs into the file', async () => {
    await saveImage({ uri: 'data:image/webp;base64,AAAA', baseName: 'img' });

    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.webp',
      'image/webp',
    );
    expect(saf.writeAsStringAsync).toHaveBeenCalledWith(
      'content://folder/img.webp',
      'AAAA',
      { encoding: 'base64' },
    );
    expect(mockedDownloadFile).not.toHaveBeenCalled();
  });

  it('URL-decodes data URIs that are not base64', async () => {
    await saveImage({
      uri: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22%22%2F%3E',
      baseName: 'img',
    });

    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.svg',
      'image/svg+xml',
    );
    expect(saf.writeAsStringAsync).toHaveBeenCalledWith(
      'content://folder/img.svg',
      '<svg xmlns=""/>',
      { encoding: 'utf8' },
    );
  });

  it('names downloaded chapter images by their real format', async () => {
    mockedReadAsString.mockResolvedValue(JPEG_HEADER);

    await saveImage({ uri: '/novels/1/2/0.b64.png', baseName: 'img' });

    expect(mockedReadAsString).toHaveBeenCalledWith(
      'file:///novels/1/2/0.b64.png',
      expect.objectContaining({ encoding: 'base64', position: 0 }),
    );
    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.jpg',
      'image/jpeg',
    );
    expect(mockedNativeFile.copyFile).toHaveBeenCalledWith(
      '/novels/1/2/0.b64.png',
      'content://folder/img.jpg',
    );
  });

  it('falls back to the path extension when the bytes are unknown', async () => {
    mockedReadAsString.mockRejectedValue(new Error('unreadable'));

    await saveImage({ uri: '/covers/a.gif', baseName: 'img' });

    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.gif',
      'image/gif',
    );
  });
});
