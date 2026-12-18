import { NOVEL_STORAGE } from '@utils/Storages';
import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';
import { load } from 'cheerio';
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

  it('uses scoped and old translations at export time and falls back to the original for missing chapters', async () => {
    const root = NOVEL_STORAGE + '/translation_cache';
    const scoped = root + '/v2/source/1/1/ar.gtx.html';
    const legacy = root + '/2_ar.html';
    const original = '/novels/1/3/index.html';
    const files = new Map([
      [
        scoped,
        '<p class="original-text">Hello<img src="https://example.org/a.png" onerror="bad()"></p><p class="translated-text" dir="auto">Alex مرحبا</p><script>bad()</script>',
      ],
      [data.chapters[0].htmlPath, '<img src="file:///novels/1/1/0.b64.png">'],
      [legacy, '<p class="translated-text">كتاب</p>'],
    ]);
    jest.mocked(NativeFile.exists).mockImplementation(async p => files.has(p));
    jest
      .mocked(NativeFile.readFile)
      .mockImplementation(async p => files.get(p) ?? '');
    const temp = '/mock/caches/epub-export-1234.epub.chapters';
    jest.mocked(NativeFile.mkdir).mockImplementation(async path => {
      if (path !== temp) throw new Error('Legacy migration unavailable');
      files.set(path, '');
    });
    jest.mocked(NativeFile.writeFile).mockImplementation(async (path, text) => {
      files.set(path, text);
    });
    const chapters = [1, 2, 3].map(id => ({
      ...data.chapters[0],
      chapterId: String(id),
      htmlPath: '/novels/1/' + id + '/index.html',
    }));
    const progress = createProgressUpdater();
    await exportEpub(
      {
        ...data,
        chapters,
        translation: { pluginId: 'source', language: 'ar', provider: 'gtx' },
      },
      progress.updateProgress,
    );
    const [metadata, sent] = jest.mocked(epub.exportEpub).mock.calls.at(-1)!;
    expect(metadata.language).toBe('ar');
    expect(data.metadata.language).toBe('en');
    expect(sent.map(ch => ch.htmlPath)).toEqual([
      temp + '/0.html',
      temp + '/1.html',
      original,
    ]);
    const $ = load(files.get(sent[0].htmlPath)!);
    expect($('.translated-text[dir="rtl"][lang="ar"]').text()).toBe(
      'Alex مرحبا',
    );
    expect($('.translated-text').attr('xml:lang')).toBe('ar');
    expect($('.original-text[dir="ltr"][lang="en"]').text()).toBe('Hello');
    expect($('img').attr('src')).toBe('file:///novels/1/1/0.b64.png');
    expect($('.original-text img,script,[onerror]')).toHaveLength(0);
    expect(files.get(scoped)).toContain('https://example.org');
    expect(files.get(temp + '/1.html')).toContain('كتاب');
    expect(NativeFile.unlink).toHaveBeenCalledWith(temp);
    expect(chapters[0].htmlPath).toBe(data.chapters[0].htmlPath);
  });

  it('keeps local EPUB illustrations in translated-only copies and discards unrelated file paths', async () => {
    const html =
      '<div class="original-text">Original<img src="file:///novels/1/a.png"><img src="file:///other/b.png"></div><p class="translated-text">نص</p>';
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest
      .mocked(NativeFile.readFile)
      .mockImplementation(async path =>
        path.includes('translation_cache') ? html : '',
      );
    jest.mocked(NativeFile.writeFile).mockResolvedValue(undefined);
    await exportEpub(
      {
        ...data,
        translation: {
          pluginId: 'local',
          provider: 'gtx',
          language: 'ar',
          mode: 'translated',
        },
      },
      createProgressUpdater().updateProgress,
    );
    const [, body] = jest.mocked(NativeFile.writeFile).mock.calls.at(-1)!;
    expect(body).not.toContain('Original');
    expect(body).toContain('file:///novels/1/a.png');
    expect(body).not.toContain('/other/');
    expect(body).toContain('نص');
  });

  it('retains the source language when no translated chapters exist', async () => {
    jest.mocked(NativeFile.exists).mockResolvedValue(false);
    await exportEpub(
      {
        ...data,
        translation: { pluginId: 'source', provider: 'gtx', language: 'ar' },
      },
      createProgressUpdater().updateProgress,
    );
    const [metadata, sent] = jest.mocked(epub.exportEpub).mock.calls.at(-1)!;
    expect(metadata.language).toBe('en');
    expect(sent).toEqual(data.chapters);
  });

  it('cleans unfinished translated copies if writing a chapter fails', async () => {
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValue('<p class="translated-text">نص</p>');
    jest
      .mocked(NativeFile.writeFile)
      .mockRejectedValueOnce(new Error('Disk full'));
    await expect(
      exportEpub(
        {
          ...data,
          translation: { pluginId: 'source', provider: 'gtx', language: 'ar' },
        },
        createProgressUpdater().updateProgress,
      ),
    ).rejects.toThrow('Disk full');
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/epub-export-1234.epub.chapters',
    );
    expect(NativeFile.unlink).toHaveBeenCalledWith(
      '/mock/caches/epub-export-1234.epub',
    );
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
