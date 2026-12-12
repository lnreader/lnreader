import { updateNovelInfo } from '@database/queries/NovelQueries';
import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';
import type { BackgroundTaskMetadata } from '@services/backgroundTasks/contracts';
import { importEpub } from '../import';

jest.mock('@database/queries/NovelQueries', () => ({
  updateNovelCategoryById: jest.fn(),
  updateNovelInfo: jest.fn(),
}));

jest.mock('@database/db', () => ({
  dbManager: {
    write: jest.fn(async () => ({ insertId: 7 })),
  },
}));

jest.mock('@modules/nitro-epub', () => ({
  epub: {
    parseNovelAndChapters: jest.fn(),
  },
}));

jest.mock('@plugins/pluginManager', () => ({ LOCAL_PLUGIN_ID: 'local' }));

jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

const parseNovelAndChapters = jest.mocked(epub.parseNovelAndChapters);
const exists = jest.mocked(NativeFile.exists);
const moveFile = jest.mocked(NativeFile.moveFile);
const mockUpdateNovelInfo = jest.mocked(updateNovelInfo);

const runImport = () => {
  let meta: BackgroundTaskMetadata = {
    name: 'Import',
    isRunning: false,
    progress: 0,
    progressText: undefined,
  };
  return importEpub({ uri: '/picked/book.epub', filename: 'book.epub' }, fn => {
    meta = fn(meta);
  });
};

const mockNovel = (cover: string | null) =>
  parseNovelAndChapters.mockResolvedValue({
    name: 'Book',
    cover,
    summary: null,
    author: null,
    artist: null,
    chapters: [],
    cssPaths: [],
    imagePaths: [],
  } as unknown as Awaited<ReturnType<typeof epub.parseNovelAndChapters>>);

describe('importEpub cover handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    exists.mockResolvedValue(true);
  });

  it('stores no cover path when the EPUB has no cover', async () => {
    mockNovel(null);

    await runImport();

    expect(mockUpdateNovelInfo).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7, cover: undefined }),
    );
  });

  it('stores no cover path when the cover file is missing', async () => {
    mockNovel('/mock/caches/epub/OEBPS/cover.jpg');
    exists.mockImplementation(async path => !path.endsWith('cover.jpg'));

    await runImport();

    expect(moveFile).not.toHaveBeenCalledWith(
      '/mock/caches/epub/OEBPS/cover.jpg',
      expect.anything(),
    );
    expect(mockUpdateNovelInfo).toHaveBeenCalledWith(
      expect.objectContaining({ cover: undefined }),
    );
  });

  it('moves the cover into the novel folder and stores its path', async () => {
    mockNovel('/mock/caches/epub/OEBPS/cover.jpg');

    await runImport();

    const coverPath = expect.stringMatching(
      /^file:\/\/.*\/local\/7\/cover\.jpg$/,
    );
    expect(moveFile).toHaveBeenCalledWith(
      '/mock/caches/epub/OEBPS/cover.jpg',
      coverPath,
    );
    expect(mockUpdateNovelInfo).toHaveBeenCalledWith(
      expect.objectContaining({ cover: coverPath }),
    );
  });
});
