import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';
import type {
  BackgroundTaskMetadata,
  EpubExportData,
} from '@services/backgroundTasks/contracts';
import { exportEpub } from '../export';

jest.mock('@modules/nitro-epub', () => ({
  epub: {
    exportEpub: jest.fn(),
  },
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

const data: EpubExportData = {
  novelName: 'Example Novel',
  destinationUri: '/storage/emulated/0/Download',
  fileName: 'Example Novel.epub',
  chapters: [
    {
      title: 'Chapter 1',
      htmlPath: '/novels/1/1/index.html',
      novelId: '1',
      chapterId: '1',
    },
  ],
  metadata: {
    title: 'Example Novel',
    language: 'en',
    coverPath: '',
    description: '',
    author: '',
    bookId: 'urn:lnreader:test',
    stylesheet: '',
    javascript: '',
  },
};

const createProgressUpdater = () => {
  let metadata: BackgroundTaskMetadata = {
    name: 'Exporting EPUB',
    isRunning: false,
    progress: 0,
    progressText: '',
  };
  return {
    getMetadata: () => metadata,
    updateProgress: jest.fn(transformer => {
      metadata = transformer(metadata);
    }),
  };
};

describe('exportEpub', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(1234);
    jest.mocked(epub.exportEpub).mockResolvedValue({
      outputPath: '/mock/caches/epub-export-1234.epub',
      chapterCount: 1,
    });
    jest.mocked(NativeFile.copyFileToDirectory).mockResolvedValue({
      uri: '/storage/emulated/0/Download/Example Novel.epub',
      size: 4096,
    });
    jest.mocked(NativeFile.exists).mockResolvedValue(true);
    jest.mocked(NativeFile.unlink).mockResolvedValue(undefined);
  });

  it('replaces the named destination through NativeFile', async () => {
    const progress = createProgressUpdater();

    await exportEpub(data, progress.updateProgress);

    expect(NativeFile.copyFileToDirectory).toHaveBeenCalledWith(
      '/mock/caches/epub-export-1234.epub',
      '/storage/emulated/0/Download',
      'Example Novel.epub',
      'application/epub+zip',
      true,
    );
    expect(progress.getMetadata()).toMatchObject({
      isRunning: false,
      progress: 1,
      completionText: 'novelScreen.epub.exportSuccess',
    });
  });

  it('exports glossary-applied copies and removes them afterwards', async () => {
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValue('<p class="Lin">Lin met Linda</p>');
    jest.mocked(NativeFile.writeFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    const progress = createProgressUpdater();

    await exportEpub(
      { ...data, glossary: { Lin: 'Rin' } },
      progress.updateProgress,
    );

    const copy = `${NativeFile.ExternalCachesDirectoryPath}/epub-glossary-1234/1.html`;
    expect(NativeFile.readFile).toHaveBeenCalledWith('/novels/1/1/index.html');
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      copy,
      '<p class="Lin">Rin met Linda</p>',
    );
    expect(jest.mocked(epub.exportEpub).mock.calls.at(-1)?.[1]).toEqual([
      { ...data.chapters[0], htmlPath: copy },
    ]);
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      `${NativeFile.ExternalCachesDirectoryPath}/epub-glossary-1234`,
    );
  });

  it('removes the glossary copies even when removing the EPUB fails', async () => {
    jest.mocked(NativeFile.readFile).mockResolvedValue('<p>Lin</p>');
    jest.mocked(NativeFile.writeFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest
      .mocked(NativeFile.unlink)
      .mockRejectedValueOnce(new Error('Busy'))
      .mockResolvedValue(undefined);

    await exportEpub(
      { ...data, glossary: { Lin: 'Rin' } },
      createProgressUpdater().updateProgress,
    );

    expect(NativeFile.unlink).toHaveBeenLastCalledWith(
      `${NativeFile.ExternalCachesDirectoryPath}/epub-glossary-1234`,
    );
  });

  it('reads the original files when there is no glossary', async () => {
    const progress = createProgressUpdater();

    await exportEpub({ ...data, glossary: {} }, progress.updateProgress);

    expect(jest.mocked(epub.exportEpub).mock.calls.at(-1)?.[1]).toEqual(
      data.chapters,
    );
  });

  it('rejects an empty destination copy instead of reporting success', async () => {
    jest.mocked(NativeFile.copyFileToDirectory).mockResolvedValue({
      uri: '/storage/emulated/0/Download/Example Novel.epub',
      size: 0,
    });
    const progress = createProgressUpdater();

    await expect(exportEpub(data, progress.updateProgress)).rejects.toThrow(
      'Exported EPUB is empty',
    );

    expect(progress.getMetadata().completionText).toBeUndefined();
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/epub-export-1234.epub',
    );
  });

  it('cleans up the generated cache file when destination replacement fails', async () => {
    jest
      .mocked(NativeFile.copyFileToDirectory)
      .mockRejectedValue(new Error('Destination replacement failed'));
    const progress = createProgressUpdater();

    await expect(exportEpub(data, progress.updateProgress)).rejects.toThrow(
      'Destination replacement failed',
    );

    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/epub-export-1234.epub',
    );
  });
});
