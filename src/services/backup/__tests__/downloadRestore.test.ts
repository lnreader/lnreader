import NativeFile from '@modules/native-file';
import {
  getChapterStorageRefs,
  restoreMissingDownloadedChapters,
  setChaptersDownloaded,
} from '@database/queries/ChapterQueries';
import { reconcileRestoredDownloadedFiles } from '../downloadRestore';
import type { ChapterStorageRef, DownloadedChapter } from '@database/types';

jest.mock('@database/queries/ChapterQueries', () => ({
  getChapterStorageRefs: jest.fn(),
  restoreMissingDownloadedChapters: jest.fn(async () => 0),
  setChaptersDownloaded: jest.fn(),
}));

jest.mock('@utils/Storages', () => ({
  NOVEL_STORAGE: '/storage/Novels',
}));

const previousChapter: DownloadedChapter = {
  id: 10,
  novelId: 1,
  path: '/chapter-10',
  name: 'Chapter 10',
  releaseTime: null,
  readTime: null,
  bookmark: false,
  unread: true,
  isDownloaded: true,
  updatedTime: null,
  chapterNumber: 10,
  page: '1',
  progress: null,
  position: 10,
  scanlator: null,
  timeSpent: 0,
  pluginId: 'fenrir',
  novelName: 'Novel',
  novelPath: '/novel',
  novelCover: null,
};

const restoredRef = (
  overrides: Partial<ChapterStorageRef> = {},
): ChapterStorageRef => ({
  pluginId: 'fenrir',
  novelPath: '/novel',
  novelId: 2,
  chapterId: 99,
  path: '/chapter-10',
  isDownloaded: false,
  ...overrides,
});

describe('reconcileRestoredDownloadedFiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getChapterStorageRefs).mockResolvedValue([restoredRef()]);
    jest.mocked(restoreMissingDownloadedChapters).mockResolvedValue(0);
    jest.mocked(setChaptersDownloaded).mockResolvedValue(undefined);
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest.mocked(NativeFile.moveFile).mockResolvedValue(undefined);
    jest.mocked(NativeFile.fileSize).mockResolvedValue(1);
    jest.mocked(NativeFile.readFile).mockResolvedValue('');
    jest.mocked(NativeFile.writeFile).mockResolvedValue(undefined);
  });

  it('moves an existing downloaded chapter, rewrites image URLs, and marks it downloaded', async () => {
    const oldDirectory = '/storage/Novels/fenrir/1/10';
    const oldIndex = `${oldDirectory}/index.html`;
    const newDirectory = '/storage/Novels/fenrir/2/99';
    const newIndex = `${newDirectory}/index.html`;
    const movedFiles = new Set<string>();

    jest.mocked(NativeFile.exists).mockImplementation(async path => {
      if (path === oldDirectory || path === oldIndex) return true;
      if (path === newIndex) return movedFiles.has(newIndex);
      return false;
    });
    jest.mocked(NativeFile.readDir).mockResolvedValue([
      {
        name: 'index.html',
        path: oldIndex,
        isDirectory: false,
      },
    ]);
    jest
      .mocked(NativeFile.moveFile)
      .mockImplementation(async (source, destination) => {
        if (
          (source === oldIndex && destination === newIndex) ||
          (source === `${newIndex}.rewrite-tmp` && destination === newIndex)
        ) {
          movedFiles.add(newIndex);
        }
      });
    jest
      .mocked(NativeFile.readFile)
      .mockResolvedValue(
        `<img src="file://${oldDirectory}/0.b64.png" alt="page">`,
      );

    const result = await reconcileRestoredDownloadedFiles([previousChapter]);

    expect(result).toEqual({ preservedCount: 1 });
    expect(restoreMissingDownloadedChapters).toHaveBeenCalledWith([
      previousChapter,
    ]);
    expect(NativeFile.moveFile).toHaveBeenCalledWith(oldIndex, newIndex);
    expect(NativeFile.writeFile).toHaveBeenCalledWith(
      `${newIndex}.rewrite-tmp`,
      `<img src="file://${newDirectory}/0.b64.png" alt="page">`,
    );
    expect(NativeFile.replaceFile).toHaveBeenCalledWith(
      `${newIndex}.rewrite-tmp`,
      newIndex,
    );
    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('marks a restored chapter downloaded when its file was restored but its flag was false', async () => {
    jest.mocked(NativeFile.exists).mockResolvedValue(true);

    const result = await reconcileRestoredDownloadedFiles([previousChapter]);

    expect(result).toEqual({ preservedCount: 1 });
    expect(NativeFile.moveFile).not.toHaveBeenCalled();
    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('does not mark a chapter downloaded when neither old nor restored file exists', async () => {
    jest.mocked(NativeFile.exists).mockResolvedValue(false);

    const result = await reconcileRestoredDownloadedFiles([previousChapter]);

    expect(result).toEqual({ preservedCount: 0 });
    expect(setChaptersDownloaded).not.toHaveBeenCalled();
  });

  it('leaves chapters the restore already marked downloaded untouched', async () => {
    jest
      .mocked(getChapterStorageRefs)
      .mockResolvedValue([restoredRef({ isDownloaded: true })]);

    const result = await reconcileRestoredDownloadedFiles([previousChapter]);

    expect(result).toEqual({ preservedCount: 0 });
    expect(NativeFile.exists).not.toHaveBeenCalled();
    expect(setChaptersDownloaded).not.toHaveBeenCalled();
  });

  it('matches across changed database ids using source identity', async () => {
    jest.mocked(getChapterStorageRefs).mockResolvedValue([
      restoredRef({
        pluginId: 'other',
        novelPath: '/other',
        path: '/other-chapter',
      }),
      restoredRef(),
    ]);
    jest.mocked(NativeFile.exists).mockResolvedValue(true);

    await reconcileRestoredDownloadedFiles([previousChapter]);

    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('returns without database work when there were no downloaded chapters', async () => {
    await expect(reconcileRestoredDownloadedFiles([])).resolves.toEqual({
      preservedCount: 0,
    });
    expect(restoreMissingDownloadedChapters).not.toHaveBeenCalled();
    expect(getChapterStorageRefs).not.toHaveBeenCalled();
    expect(setChaptersDownloaded).not.toHaveBeenCalled();
  });
});
