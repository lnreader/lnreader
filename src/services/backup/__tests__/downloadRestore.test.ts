import NativeFile from '@modules/native-file';
import {
  getChapterStorageRefs,
  setChaptersDownloaded,
} from '@database/queries/ChapterQueries';
import { reconcileRestoredDownloadedFiles } from '../downloadRestore';
import type { ChapterStorageRef } from '@database/types';

jest.mock('@database/queries/ChapterQueries', () => ({
  getChapterStorageRefs: jest.fn(),
  setChaptersDownloaded: jest.fn(),
}));

jest.mock('@utils/Storages', () => ({
  NOVEL_STORAGE: '/storage/Novels',
}));

const previousRef: ChapterStorageRef = {
  pluginId: 'fenrir',
  novelPath: '/novel',
  novelId: 1,
  chapterId: 10,
  path: '/chapter-10',
  isDownloaded: true,
};

const restoredRef = (
  overrides: Partial<ChapterStorageRef> = {},
): ChapterStorageRef => ({
  ...previousRef,
  novelId: 2,
  chapterId: 99,
  isDownloaded: false,
  ...overrides,
});

describe('reconcileRestoredDownloadedFiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getChapterStorageRefs).mockResolvedValue([restoredRef()]);
    jest.mocked(setChaptersDownloaded).mockResolvedValue(undefined);
    jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
    jest.mocked(NativeFile.moveFile).mockResolvedValue(undefined);
  });

  it('moves an existing downloaded chapter to its restored ids and marks it downloaded', async () => {
    const oldDirectory = '/storage/Novels/fenrir/1/10';
    const oldIndex = `${oldDirectory}/index.html`;
    const newIndex = '/storage/Novels/fenrir/2/99/index.html';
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
        if (source === oldIndex && destination === newIndex) {
          movedFiles.add(newIndex);
        }
      });

    const result = await reconcileRestoredDownloadedFiles([previousRef]);

    expect(result).toEqual({ preservedCount: 1 });
    expect(NativeFile.moveFile).toHaveBeenCalledWith(oldIndex, newIndex);
    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('marks a restored chapter downloaded when its file was restored but its flag was false', async () => {
    jest.mocked(NativeFile.exists).mockResolvedValue(true);

    const result = await reconcileRestoredDownloadedFiles([previousRef]);

    expect(result).toEqual({ preservedCount: 1 });
    expect(NativeFile.moveFile).not.toHaveBeenCalled();
    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('does not mark a chapter downloaded when neither old nor restored file exists', async () => {
    jest.mocked(NativeFile.exists).mockResolvedValue(false);

    const result = await reconcileRestoredDownloadedFiles([previousRef]);

    expect(result).toEqual({ preservedCount: 0 });
    expect(setChaptersDownloaded).not.toHaveBeenCalled();
  });

  it('leaves chapters the restore already marked downloaded untouched', async () => {
    jest
      .mocked(getChapterStorageRefs)
      .mockResolvedValue([restoredRef({ isDownloaded: true })]);

    const result = await reconcileRestoredDownloadedFiles([previousRef]);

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

    await reconcileRestoredDownloadedFiles([previousRef]);

    expect(setChaptersDownloaded).toHaveBeenCalledWith([99], true);
  });

  it('returns without database work when there were no downloaded refs', async () => {
    await expect(reconcileRestoredDownloadedFiles([])).resolves.toEqual({
      preservedCount: 0,
    });
    expect(getChapterStorageRefs).not.toHaveBeenCalled();
    expect(setChaptersDownloaded).not.toHaveBeenCalled();
  });
});
