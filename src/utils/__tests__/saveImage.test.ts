import { StorageAccessFramework } from 'expo-file-system/legacy';

import NativeFile from '@modules/native-file';
import { downloadFile } from '@plugins/helpers/fetch';
import { saveImage } from '../saveImage';

jest.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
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
const mockedNativeFile = NativeFile as jest.Mocked<typeof NativeFile>;
const mockedDownloadFile = downloadFile as jest.MockedFunction<
  typeof downloadFile
>;

beforeEach(() => {
  jest.clearAllMocks();
  saf.requestDirectoryPermissionsAsync.mockResolvedValue({
    granted: true,
    directoryUri: 'content://folder',
  });
  saf.createFileAsync.mockImplementation(async (_dir, name) => {
    return `content://folder/${name}`;
  });
  mockedNativeFile.unlink.mockResolvedValue(undefined);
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

    await expect(
      saveImage({
        uri: 'https://site/pics/a.JPG?w=200',
        baseName: 'img',
        requestInit,
      }),
    ).resolves.toBe(true);

    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.jpg',
      'image/jpeg',
    );
    expect(mockedDownloadFile).toHaveBeenCalledWith(
      'https://site/pics/a.JPG?w=200',
      '/mock/caches/img.jpg',
      { headers: { Referer: 'https://site/' } },
    );
    expect(mockedDownloadFile.mock.calls[0][2]).not.toBe(requestInit);
    expect(mockedNativeFile.copyFile).toHaveBeenCalledWith(
      '/mock/caches/img.jpg',
      'content://folder/img.jpg',
    );
    expect(mockedNativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/img.jpg',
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

  it('copies local files and falls back to png for unknown extensions', async () => {
    await saveImage({ uri: '/novels/1/2/0.b64', baseName: 'img' });

    expect(saf.createFileAsync).toHaveBeenCalledWith(
      'content://folder',
      'img.png',
      'image/png',
    );
    expect(mockedNativeFile.copyFile).toHaveBeenCalledWith(
      '/novels/1/2/0.b64',
      'content://folder/img.png',
    );
  });
});
