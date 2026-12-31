import '../../../__tests__/mocks';
import {
  CHAPTER_BATCH_SIZE,
  ChapterFilterKey,
  ChapterOrderKey,
} from '@database/constants';
import { ChapterInfo, DBNovelInfo } from '@database/types';
import { ChapterRow } from '@database/schema';
import {
  getChapterCount,
  getChapterCountSync,
  getChapterByPathSync,
  getCustomPages,
  getFirstUnreadChapter,
  getLastReadChapterSync,
  getNovelChaptersSync,
  getPageChapters,
  getPageChaptersBatched,
  insertChapters,
} from '@database/queries/ChapterQueries';
import {
  getNovelById,
  getNovelByPath,
  insertNovelAndChapters,
} from '@database/queries/NovelQueries';
import { fetchNovel, fetchPage } from '@services/plugin/fetch';
import { createBootstrapService } from '../store-helper/bootstrapService';

const PLUGIN_ID = 'test-plugin';
const NOVEL_PATH = '/novels/test';

const settingsSort: ChapterOrderKey = 'positionAsc';
const settingsFilter: ChapterFilterKey[] = [];

const mockNovel: DBNovelInfo = {
  id: 1,
  path: NOVEL_PATH,
  pluginId: PLUGIN_ID,
  name: 'Test Novel',
  inLibrary: false,
  totalPages: 0,
  chaptersDownloaded: 0,
  chaptersUnread: 0,
  totalChapters: 0,
  lastReadAt: null,
  lastUpdatedAt: null,
};

const makeChapter = (
  id: number,
  overrides: Partial<ChapterRow> = {},
): ChapterRow => ({
  id,
  novelId: mockNovel.id,
  name: `Chapter ${id}`,
  path: `/chapter/${id}`,
  updatedTime: '2024-01-02',
  readTime: '2024-01-03',
  chapterNumber: id,
  unread: true,
  isDownloaded: false,
  bookmark: false,
  progress: 0,
  page: '1',
  position: id,
  scanlator: null,
  timeSpent: 0,
  ...overrides,
  releaseTime: overrides.releaseTime ?? '2024-01-01',
});

const mockChapters: ChapterInfo[] = [
  makeChapter(1),
  makeChapter(2),
  makeChapter(3),
];

const mockGetCustomPages = getCustomPages as jest.MockedFunction<
  typeof getCustomPages
>;
const mockGetNovelByPath = getNovelByPath as jest.MockedFunction<
  typeof getNovelByPath
>;
const mockGetNovelById = getNovelById as jest.MockedFunction<
  typeof getNovelById
>;
const mockFetchNovel = fetchNovel as jest.MockedFunction<typeof fetchNovel>;
const mockInsertNovelAndChapters =
  insertNovelAndChapters as jest.MockedFunction<typeof insertNovelAndChapters>;
const mockGetChapterCount = getChapterCount as jest.MockedFunction<
  typeof getChapterCount
>;
const mockGetChapterCountSync = getChapterCountSync as jest.MockedFunction<
  typeof getChapterCountSync
>;
const mockGetPageChaptersBatched =
  getPageChaptersBatched as jest.MockedFunction<typeof getPageChaptersBatched>;
const mockGetNovelChaptersSync = getNovelChaptersSync as jest.MockedFunction<
  typeof getNovelChaptersSync
>;
const mockFetchPage = fetchPage as jest.MockedFunction<typeof fetchPage>;
const mockInsertChapters = insertChapters as jest.MockedFunction<
  typeof insertChapters
>;
const mockGetPageChapters = getPageChapters as jest.MockedFunction<
  typeof getPageChapters
>;
const mockGetFirstUnreadChapter = getFirstUnreadChapter as jest.MockedFunction<
  typeof getFirstUnreadChapter
>;
const mockGetChapterByPathSync = getChapterByPathSync as jest.MockedFunction<
  typeof getChapterByPathSync
>;
const mockGetLastReadChapterSync =
  getLastReadChapterSync as jest.MockedFunction<typeof getLastReadChapterSync>;

const setupDbFirstSuccess = () => {
  mockGetCustomPages.mockReturnValue([{ page: '1' }]);
  mockGetNovelById.mockReturnValue(mockNovel);
  mockGetNovelByPath.mockReturnValue(mockNovel);
  mockGetChapterCount.mockResolvedValue(mockChapters.length);
  mockGetChapterCountSync.mockReturnValue(mockChapters.length); //@ts-ignore
  mockGetPageChaptersBatched.mockResolvedValue(mockChapters);
  mockGetNovelChaptersSync.mockReturnValue(mockChapters); //@ts-ignore
  mockGetFirstUnreadChapter.mockReturnValue(mockChapters[0]);
};

describe('bootstrapService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns success payload from db-first branch', async () => {
    setupDbFirstSuccess();
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.novel).toEqual(mockNovel);
    expect(result.pages).toEqual(['1']);
    expect(result.chapters).toEqual(mockChapters);
    expect(result.firstUnreadChapter).toEqual(mockChapters[0]);
    expect(result.batchInformation).toEqual({
      batch: 0,
      total: 0,
      totalChapters: mockChapters.length,
    });
    expect(mockGetNovelByPath).toHaveBeenCalledWith(NOVEL_PATH, PLUGIN_ID);
    expect(mockGetChapterCount).toHaveBeenCalledWith(
      mockNovel.id,
      '1',
      settingsFilter,
      undefined,
    );
  });

  it('falls back to source page and inserts chapters when db count is 0', async () => {
    setupDbFirstSuccess();
    mockGetChapterCount
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(mockChapters.length);
    mockFetchPage.mockResolvedValue({
      chapters: mockChapters.map(ch => ({ ...ch, page: null })),
    } as never);
    mockGetPageChapters.mockResolvedValue(mockChapters);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(mockFetchPage).toHaveBeenCalledWith(PLUGIN_ID, NOVEL_PATH, '1');
    expect(mockInsertChapters).toHaveBeenCalled();
    expect(mockGetPageChapters).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      settingsFilter,
      '1',
      undefined,
      undefined,
      undefined,
    );
    expect(result.batchInformation.totalChapters).toBe(mockChapters.length);
  });

  it('returns missing-novel when source insert path still resolves no novel', async () => {
    mockGetNovelByPath
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(undefined);
    mockFetchNovel.mockResolvedValue({ ...mockNovel, chapters: [] } as never);
    mockInsertNovelAndChapters.mockResolvedValue(undefined);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result).toEqual({ ok: false, reason: 'missing-novel' });
  });

  it('marks novel refreshed after fetching and inserting a novel missing from db', async () => {
    setupDbFirstSuccess();
    mockGetNovelByPath
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(mockNovel);
    mockFetchNovel.mockResolvedValue({ ...mockNovel, chapters: [] } as never);
    mockInsertNovelAndChapters.mockResolvedValue(mockNovel.id);
    const markNovelRefreshed = jest.fn();
    const service = createBootstrapService({
      markNovelRefreshed,
    } as never);

    const result = await service.bootstrapNovelAsync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    expect(markNovelRefreshed).toHaveBeenCalledWith(PLUGIN_ID, NOVEL_PATH);
  });

  it('marks novel refreshed after refetching chapters for a stored novel with no chapters', async () => {
    setupDbFirstSuccess();
    mockGetCustomPages.mockReturnValueOnce([]);
    mockGetNovelByPath
      .mockReturnValueOnce(mockNovel)
      .mockReturnValueOnce(mockNovel);
    mockFetchNovel.mockResolvedValue({ ...mockNovel, chapters: [] } as never);
    mockInsertChapters.mockResolvedValue(undefined as never);
    const markNovelRefreshed = jest.fn();
    const service = createBootstrapService({
      markNovelRefreshed,
    } as never);

    const result = await service.bootstrapNovelAsync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    expect(mockFetchNovel).toHaveBeenCalledWith(PLUGIN_ID, NOVEL_PATH);
    expect(mockInsertChapters).toHaveBeenCalledWith(mockNovel.id, [], {
      lastRead: undefined,
    });
    expect(markNovelRefreshed).toHaveBeenCalledWith(PLUGIN_ID, NOVEL_PATH);
  });

  it('keeps the error thrown by the plugin when the novel cannot be fetched', async () => {
    const pluginError = new Error('Daily limit reached');
    mockGetNovelByPath.mockReturnValueOnce(undefined);
    mockFetchNovel.mockRejectedValueOnce(pluginError);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result).toEqual({ ok: false, reason: 'error', error: pluginError });
    expect(!result.ok && result.error).toBe(pluginError);
    expect(mockInsertNovelAndChapters).not.toHaveBeenCalled();
  });

  it('returns error result when underlying data operation throws', async () => {
    setupDbFirstSuccess();
    mockGetChapterCount.mockRejectedValue(new Error('db failed'));
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('error');
  });

  it('dedupes in-flight bootstrap per ${pluginId}_${novelPath}', async () => {
    setupDbFirstSuccess();
    mockGetChapterCount.mockImplementation(
      () =>
        new Promise(resolve =>
          setTimeout(() => resolve(mockChapters.length), 10),
        ),
    );
    const service = createBootstrapService();

    const [result1, result2] = await Promise.all([
      service.bootstrapNovelAsync({
        novel: mockNovel,
        novelPath: NOVEL_PATH,
        pluginId: PLUGIN_ID,
        pageIndex: 0,
        settingsSort,
        settingsFilter,
      }),
      service.bootstrapNovelAsync({
        novel: mockNovel,
        novelPath: NOVEL_PATH,
        pluginId: PLUGIN_ID,
        pageIndex: 0,
        settingsSort,
        settingsFilter,
      }),
    ]);

    expect(result1.ok).toBe(true);
    expect(result2.ok).toBe(true);
    expect(mockGetChapterCount).toHaveBeenCalledTimes(1);
  });

  it('uses custom pages and selected page index when custom pages are available', async () => {
    setupDbFirstSuccess();
    mockGetCustomPages.mockReturnValue([
      { page: '1' },
      { page: '3' },
    ] as ReturnType<typeof getCustomPages>);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 1,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.pages).toEqual(['1', '3']);
    expect(result.pageIndex).toBe(1);
    expect(mockGetChapterCount).toHaveBeenCalledWith(
      mockNovel.id,
      '3',
      settingsFilter,
      undefined,
    );
    expect(mockGetPageChaptersBatched).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      settingsFilter,
      '3',
      0,
      undefined,
    );
  });

  it('preserves a single named custom page', async () => {
    setupDbFirstSuccess();
    mockGetCustomPages.mockReturnValue([{ page: 'Chapters' }] as ReturnType<
      typeof getCustomPages
    >);

    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.pages).toEqual(['Chapters']);
    expect(mockGetChapterCount).toHaveBeenCalledWith(
      mockNovel.id,
      'Chapters',
      settingsFilter,
      undefined,
    );
  });

  it('clamps a persisted page index to the available pages', async () => {
    setupDbFirstSuccess();
    mockGetCustomPages.mockReturnValue([
      { page: '1' },
      { page: '3' },
    ] as ReturnType<typeof getCustomPages>);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 99,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.pageIndex).toBe(1);
    expect(mockGetChapterCount).toHaveBeenCalledWith(
      mockNovel.id,
      '3',
      settingsFilter,
      undefined,
    );
  });

  it('does not add an empty batch for an exact 1000 chapter page', async () => {
    setupDbFirstSuccess();
    mockGetChapterCount.mockResolvedValue(1000);
    const service = createBootstrapService();

    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.batchInformation.total).toBe(0);
  });

  it('getNextChapterBatch loads the next batch when available', async () => {
    mockGetPageChaptersBatched.mockResolvedValue([makeChapter(10)]);
    const service = createBootstrapService();

    const result = await service.getNextChapterBatch({
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      batchInformation: { batch: 0, total: 2 },
    });

    expect(mockGetPageChaptersBatched).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      settingsFilter,
      '1',
      1,
      undefined,
    );
    expect(result).toEqual({
      batch: 1,
      chapters: [expect.objectContaining({ id: 10 })],
    });
  });

  it('getNextChapterBatch returns undefined when at last batch', async () => {
    const service = createBootstrapService();

    const result = await service.getNextChapterBatch({
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      batchInformation: { batch: 1, total: 1 },
    });

    expect(result).toBeUndefined();
    expect(mockGetPageChaptersBatched).not.toHaveBeenCalled();
  });

  it('loadUpToBatch only loads until total batch count', async () => {
    mockGetPageChaptersBatched.mockResolvedValue([makeChapter(11)]);
    const onBatchLoaded = jest.fn();
    const service = createBootstrapService();

    await service.loadUpToBatch({
      targetBatch: 4,
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      batchInformation: { batch: 0, total: 1 },
      onBatchLoaded,
    });

    expect(mockGetPageChaptersBatched).toHaveBeenCalledTimes(1);
    expect(onBatchLoaded).toHaveBeenCalledWith(1, [
      expect.objectContaining({ id: 11 }),
    ]);
  });

  it('bootstrapNovelSync uses filtered sync count for totalChapters', () => {
    setupDbFirstSuccess();
    mockGetChapterCountSync.mockReturnValue(2);
    mockGetNovelByPath.mockReturnValue({
      ...mockNovel,
      totalChapters: 999,
      chaptersDownloaded: 3,
      chaptersUnread: 3,
      lastReadAt: null,
      lastUpdatedAt: null,
    });
    mockGetNovelChaptersSync.mockReturnValue([
      mockChapters[0],
      mockChapters[2],
    ]);
    const service = createBootstrapService();

    const result = service.bootstrapNovelSync({
      novel: undefined,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter: ['not-read'],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.batchInformation.totalChapters).toBe(2);
    expect(mockGetChapterCountSync).toHaveBeenCalledWith(
      mockNovel.id,
      '1',
      ['not-read'],
      undefined,
    );
  });

  it('bootstrapNovelSync returns missing-chapters only when unfiltered count is zero', () => {
    setupDbFirstSuccess();
    mockGetChapterCountSync.mockReturnValue(0);
    const service = createBootstrapService();

    const unfiltered = service.bootstrapNovelSync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter: [],
    });
    expect(unfiltered).toEqual({ ok: false, reason: 'missing-chapters' });

    const filtered = service.bootstrapNovelSync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter: ['not-read'],
    });
    expect(filtered.ok).toBe(true);
  });

  it('bootstrapNovelSync passes excludedScanlators down to queries', () => {
    setupDbFirstSuccess();
    const service = createBootstrapService();

    const result = service.bootstrapNovelSync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter: [],
      excludedScanlators: ['Scan A'],
    });

    expect(result.ok).toBe(true);
    expect(mockGetChapterCountSync).toHaveBeenCalledWith(
      mockNovel.id,
      '1',
      [],
      ['Scan A'],
    );
    expect(mockGetNovelChaptersSync).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      [],
      '1',
      1000,
      ['Scan A'],
    );
  });

  it('reconciles stale lastRead id by path and marks lastReadChanged', async () => {
    setupDbFirstSuccess();
    const staleLastRead = makeChapter(24788, {
      novelId: 99,
      path: '/chapter/231',
      name: 'Chapter 231',
    });
    const dbChapter = makeChapter(231, {
      novelId: mockNovel.id,
      path: '/chapter/231',
      name: 'Chapter 231',
    });
    mockGetChapterByPathSync.mockReturnValue(dbChapter);
    const novelWithChapters = {
      ...mockNovel,
      totalChapters: mockChapters.length,
    };
    mockGetNovelById.mockReturnValue(novelWithChapters);
    const service = createBootstrapService();

    const syncResult = service.bootstrapNovelSync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: staleLastRead,
    });
    expect(syncResult).toMatchObject({
      ok: true,
      lastRead: dbChapter,
      lastReadChanged: true,
    });

    const asyncResult = await service.bootstrapNovelAsync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: staleLastRead,
    });
    expect(asyncResult).toMatchObject({
      ok: true,
      lastRead: dbChapter,
      lastReadChanged: true,
    });
  });

  it('falls back to getLastReadChapterSync when lastRead is missing or corrupted', async () => {
    setupDbFirstSuccess();
    const fallbackChapter = makeChapter(231, {
      novelId: mockNovel.id,
      path: '/chapter/231',
      readTime: '2026-12-09 21:36:08',
    });
    const novelWithChapters = {
      ...mockNovel,
      totalChapters: mockChapters.length,
    };
    mockGetNovelById.mockReturnValue(novelWithChapters);
    const service = createBootstrapService();

    // Missing lastRead -> restores from readTime history
    mockGetLastReadChapterSync.mockReturnValueOnce(fallbackChapter);
    const missingResult = service.bootstrapNovelSync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: undefined,
    });
    expect(missingResult).toMatchObject({
      ok: true,
      lastRead: fallbackChapter,
      lastReadChanged: true,
    });

    // Corrupted lastRead (path not in novel) -> falls back to undefined if no readTime
    mockGetChapterByPathSync.mockReturnValueOnce(undefined);
    mockGetLastReadChapterSync.mockReturnValueOnce(undefined);
    const corruptedResult = service.bootstrapNovelSync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: makeChapter(999, { path: '/foreign/ch' }),
    });
    expect(corruptedResult).toMatchObject({
      ok: true,
      lastRead: undefined,
      lastReadChanged: true,
    });
  });

  it('guards against malformed lastRead missing path and detects field drift when id/novelId match', () => {
    setupDbFirstSuccess();
    const novelWithChapters = {
      ...mockNovel,
      totalChapters: mockChapters.length,
    };
    mockGetNovelById.mockReturnValue(novelWithChapters);
    const service = createBootstrapService();

    const fallbackChapter = makeChapter(231, {
      novelId: mockNovel.id,
      path: '/chapter/231',
      readTime: '2026-12-09 21:36:08',
    });
    mockGetLastReadChapterSync.mockReturnValueOnce(fallbackChapter);
    const malformedResult = service.bootstrapNovelSync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: { id: 231 } as ChapterInfo,
    });
    expect(mockGetChapterByPathSync).not.toHaveBeenCalled();
    expect(malformedResult).toMatchObject({
      ok: true,
      lastRead: fallbackChapter,
      lastReadChanged: true,
    });

    const staleFields = makeChapter(231, {
      novelId: mockNovel.id,
      path: '/chapter/231',
      progress: 10,
      readTime: '2026-12-01 00:00:00',
    });
    const refreshedDbRow = makeChapter(231, {
      novelId: mockNovel.id,
      path: '/chapter/231',
      progress: 63,
      readTime: '2026-12-09 21:39:50',
    });
    mockGetChapterByPathSync.mockReturnValueOnce(refreshedDbRow);
    const driftResult = service.bootstrapNovelSync({
      novel: novelWithChapters,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      lastRead: staleFields,
    });
    expect(driftResult).toMatchObject({
      ok: true,
      lastRead: refreshedDbRow,
      lastReadChanged: true,
    });
  });
});

describe('bootstrapService.reloadLoadedChapters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('re-reads every loaded batch in one query with a fresh count', async () => {
    mockGetChapterCount.mockResolvedValue(2500);
    mockGetPageChapters.mockResolvedValue(mockChapters);

    const result = await createBootstrapService().reloadLoadedChapters({
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      settingsSort,
      settingsFilter: ['not-read'],
      loadedBatch: 1,
      excludedScanlators: ['Group A'],
    });

    expect(mockGetChapterCount).toHaveBeenCalledWith(
      1,
      '1',
      ['not-read'],
      ['Group A'],
    );
    expect(mockGetPageChapters).toHaveBeenCalledWith(
      1,
      settingsSort,
      ['not-read'],
      '1',
      undefined,
      2000,
      ['Group A'],
    );
    expect(result).toEqual({
      chapters: mockChapters,
      batchInformation: { batch: 1, total: 2, totalChapters: 2500 },
    });
  });

  it('loads fewer batches when a write shrank the filtered list', async () => {
    mockGetChapterCount.mockResolvedValue(400);
    mockGetPageChapters.mockResolvedValue(mockChapters);

    const result = await createBootstrapService().reloadLoadedChapters({
      novel: mockNovel,
      pages: ['1'],
      pageIndex: 0,
      settingsSort,
      settingsFilter: ['not-read'],
      loadedBatch: 1,
    });

    expect(mockGetPageChapters).toHaveBeenCalledWith(
      1,
      settingsSort,
      ['not-read'],
      '1',
      undefined,
      1000,
      undefined,
    );
    expect(result.batchInformation).toEqual({
      batch: 0,
      total: 0,
      totalChapters: 400,
    });
  });
});

describe('bootstrapService.bootstrapNovelAsync loadedBatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setupDbFirstSuccess();
  });

  it('preserves loadedBatch up to the available total batches when reloading', async () => {
    const totalChapters = CHAPTER_BATCH_SIZE * 3;
    mockGetChapterCount.mockResolvedValue(totalChapters);
    mockGetPageChapters.mockResolvedValue(mockChapters);

    const service = createBootstrapService();
    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      loadedBatch: 2,
    });

    expect(mockGetPageChapters).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      settingsFilter,
      '1',
      undefined,
      3 * CHAPTER_BATCH_SIZE,
      undefined,
    );
    expect(mockGetPageChaptersBatched).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      batchInformation: {
        batch: 2,
        total: 2,
        totalChapters,
      },
    });
  });

  it('clamps loadedBatch when it exceeds the current total batches', async () => {
    const totalChapters = CHAPTER_BATCH_SIZE * 2;
    mockGetChapterCount.mockResolvedValue(totalChapters);
    mockGetPageChapters.mockResolvedValue(mockChapters);

    const service = createBootstrapService();
    const result = await service.bootstrapNovelAsync({
      novel: mockNovel,
      novelPath: NOVEL_PATH,
      pluginId: PLUGIN_ID,
      pageIndex: 0,
      settingsSort,
      settingsFilter,
      loadedBatch: 5,
    });

    expect(mockGetPageChapters).toHaveBeenCalledWith(
      mockNovel.id,
      settingsSort,
      settingsFilter,
      '1',
      undefined,
      2 * CHAPTER_BATCH_SIZE,
      undefined,
    );
    expect(result).toMatchObject({
      ok: true,
      batchInformation: {
        batch: 1,
        total: 1,
        totalChapters,
      },
    });
  });
});
