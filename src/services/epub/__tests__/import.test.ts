import NativeFile from '@modules/native-file';
import { epub } from '@modules/nitro-epub';
import type { BackgroundTaskMetadata } from '@services/backgroundTasks/contracts';
import { importEpub } from '../import';

jest.mock('@modules/nitro-epub', () => ({
  epub: {
    parseNovelAndChapters: jest.fn(),
  },
}));

jest.mock('@plugins/pluginManager', () => ({
  LOCAL_PLUGIN_ID: 'local',
}));

jest.mock('@database/db', () => ({
  dbManager: {
    write: jest.fn(async () => ({ insertId: 5 })),
  },
}));

jest.mock('@database/queries/NovelQueries', () => ({
  updateNovelCategoryById: jest.fn(),
  updateNovelInfo: jest.fn(),
}));

jest.mock('@i18n/translations', () => ({
  getString: (key: string) => key,
}));

jest.mock('@utils/showToast', () => ({
  showToast: jest.fn(),
}));

const epubFilePath = `${NativeFile.ExternalCachesDirectoryPath}/novel.epub`;
const epubDirPath = `${NativeFile.ExternalCachesDirectoryPath}/epub`;

const runImport = () => {
  let metadata: BackgroundTaskMetadata = {
    name: 'Importing EPUB',
    isRunning: false,
    progress: 0,
    progressText: '',
  };
  return importEpub(
    { uri: 'content://book.epub', filename: 'book.epub' },
    transformer => {
      metadata = transformer(metadata);
    },
  );
};

describe('importEpub', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (NativeFile.exists as jest.Mock).mockReturnValue(true);
  });

  it('removes the copied EPUB and its extracted files after importing', async () => {
    (epub.parseNovelAndChapters as jest.Mock).mockResolvedValue({
      name: 'Book',
      chapters: [],
      imagePaths: [],
      cssPaths: [],
    });

    await runImport();

    expect(NativeFile.unlink).toHaveBeenCalledWith(epubFilePath);
    expect(NativeFile.unlink).toHaveBeenLastCalledWith(epubDirPath);
  });

  it('removes the temporary files when the import fails', async () => {
    (epub.parseNovelAndChapters as jest.Mock).mockRejectedValue(
      new Error('Invalid EPUB'),
    );

    await runImport();

    expect(NativeFile.unlink).toHaveBeenCalledWith(epubFilePath);
    expect(NativeFile.unlink).toHaveBeenLastCalledWith(epubDirPath);
  });

  it('keeps the import result when a temporary file cannot be removed', async () => {
    (epub.parseNovelAndChapters as jest.Mock).mockResolvedValue({
      name: 'Book',
      chapters: [],
      imagePaths: [],
      cssPaths: [],
    });
    (NativeFile.unlink as jest.Mock).mockImplementation(async path => {
      if (path === epubFilePath) {
        throw new Error('busy');
      }
    });

    await expect(runImport()).resolves.toBeUndefined();
    expect(NativeFile.unlink).toHaveBeenLastCalledWith(epubDirPath);
  });
});
