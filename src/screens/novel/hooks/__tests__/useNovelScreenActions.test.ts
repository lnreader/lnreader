import { renderHook } from '@testing-library/react-native';
import { useNovelScreenActions } from '../useNovelScreenActions';

const mockDeleteChapters = jest.fn();
const mockGetDownloaded = jest.fn();
const mockShowToast = jest.fn();
const mockDownloadChapters = jest.fn();
const mockGetUndownloadedChapters = jest.fn();

jest.mock('@utils/showToast', () => ({
  showToast: (...args: unknown[]) => mockShowToast(...args),
}));

jest.mock('@database/queries/ChapterQueries', () => ({
  getAllUndownloadedAndUnreadChapters: jest.fn(),
  getAllUndownloadedChapters: jest.fn(),
  getChaptersByIds: jest.fn(),
  getNovelDownloadedChapters: (...args: unknown[]) =>
    mockGetDownloaded(...args),
}));

jest.mock('@hooks/persisted', () => ({
  useDownload: () => ({ downloadChapters: mockDownloadChapters }),
}));

jest.mock('@services/plugin/fetch', () => ({ resolveUrl: jest.fn() }));

jest.mock('../../NovelContext', () => ({
  useNovelActions: () => ({
    bookmarkChapters: jest.fn(),
    deleteChapters: mockDeleteChapters,
    markChaptersRead: jest.fn(),
    markChaptersUnreadAndResetProgress: jest.fn(),
    markPreviouschaptersRead: jest.fn(),
    markPreviousChaptersUnread: jest.fn(),
  }),
}));

const novel = { id: 1, name: 'Novel', pluginId: 'p', isLocal: false } as any;
const ch = (id: number) => ({ id, isDownloaded: true }) as any;
const flush = () => new Promise(resolve => setImmediate(resolve));

const setup = (withNovel = true) =>
  renderHook(() =>
    useNovelScreenActions({
      getUndownloadedChapters: mockGetUndownloadedChapters,
      clearSelection: jest.fn(),
      novel: withNovel ? novel : undefined,
      selectedIds: [],
      selectedChapters: [],
    }),
  ).result.current;

describe('deleteDownloadedChapters', () => {
  beforeEach(() => jest.clearAllMocks());

  it('deletes every downloaded chapter, not only the ones loaded on screen', async () => {
    mockGetDownloaded.mockResolvedValue([ch(1), ch(2), ch(900), ch(1500)]);

    setup().deleteDownloadedChapters();
    await flush();

    expect(mockGetDownloaded).toHaveBeenCalledWith(1);
    expect(mockDeleteChapters).toHaveBeenCalledWith([1, 2, 900, 1500]);
  });

  it('does nothing when no chapter is downloaded', async () => {
    mockGetDownloaded.mockResolvedValue([]);

    setup().deleteDownloadedChapters();
    await flush();

    expect(mockDeleteChapters).not.toHaveBeenCalled();
  });

  it('tells the user when the lookup fails instead of failing silently', async () => {
    mockGetDownloaded.mockRejectedValue(new Error('db failed'));

    setup().deleteDownloadedChapters();
    await flush();

    expect(mockShowToast).toHaveBeenCalledWith('db failed');
    expect(mockDeleteChapters).not.toHaveBeenCalled();
  });

  it('does nothing without a novel', async () => {
    setup(false).deleteDownloadedChapters();
    await flush();

    expect(mockGetDownloaded).not.toHaveBeenCalled();
    expect(mockDeleteChapters).not.toHaveBeenCalled();
  });
});

describe('translate selection', () => {
  const translateButton = (translateSelection?: () => void) =>
    renderHook(() =>
      useNovelScreenActions({
        getUndownloadedChapters: mockGetUndownloadedChapters,
        clearSelection: jest.fn(),
        novel,
        selectedIds: [1],
        selectedChapters: [ch(1)],
        translateSelection,
      }),
    ).result.current.selectionActions.find(({ icon }) => icon === 'translate');

  it('is not offered while translation is turned off', () => {
    expect(translateButton()).toBeUndefined();
  });

  it('opens the offline or online choice', () => {
    const translateSelection = jest.fn();

    translateButton(translateSelection)?.onPress();

    expect(translateSelection).toHaveBeenCalled();
  });
});

describe('downloadAvailableChapters', () => {
  beforeEach(() => jest.clearAllMocks());

  it('downloads the next chapters from the whole list, not only the loaded ones', async () => {
    const next = [1001, 1002, 1003, 1004, 1005].map(id => ({
      id,
      isDownloaded: false,
    }));
    mockGetUndownloadedChapters.mockResolvedValue(next);

    await setup().downloadAvailableChapters(5);

    expect(mockGetUndownloadedChapters).toHaveBeenCalledWith(5, undefined);
    expect(mockDownloadChapters).toHaveBeenCalledWith(novel, next);
  });

  it('passes the unread-only option through for custom amounts', async () => {
    mockGetUndownloadedChapters.mockResolvedValue([]);

    await setup().downloadAvailableChapters(1100, { unreadOnly: true });

    expect(mockGetUndownloadedChapters).toHaveBeenCalledWith(1100, {
      unreadOnly: true,
    });
  });

  it('tells the user when the lookup fails instead of failing silently', async () => {
    mockGetUndownloadedChapters.mockRejectedValue(new Error('db failed'));

    await expect(setup().downloadAvailableChapters(5)).resolves.toBeUndefined();

    expect(mockShowToast).toHaveBeenCalledWith('db failed');
    expect(mockDownloadChapters).not.toHaveBeenCalled();
  });

  it('does nothing when every chapter is downloaded', async () => {
    mockGetUndownloadedChapters.mockResolvedValue([]);

    await setup().downloadAvailableChapters(10);

    expect(mockDownloadChapters).not.toHaveBeenCalled();
  });
});
