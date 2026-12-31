/**
 * Opens novels that were stored without chapters, against a real in-memory
 * database and the real plugin fetch functions; only the plugin is fake.
 */

import './mockDb';
import { setupTestDatabase, getTestDb } from './setup';
import {
  insertTestCategory,
  insertTestChapter,
  insertTestNovel,
  insertTestNovelCategory,
} from './testData';
import { getPlugin } from '@plugins/pluginManager';
import { createBootstrapService } from '@hooks/persisted/useNovel/store-helper/bootstrapService';
import type { ChapterFilterKey } from '@database/constants';
import { getNovelByPath } from '@database/queries/NovelQueries';
import type { ChapterInfo, NovelInfo } from '@database/types';
import type { ChapterItem } from '@plugins/types';

jest.mock('@hooks/persisted/useSettings', () => ({
  getLibraryDefaultCategoryId: () => undefined,
}));
jest.mock('@services/updates/novelRefreshCooldown', () => ({
  markNovelRefreshed: jest.fn(),
}));
jest.mock('@plugins/helpers/challengeVerification', () => ({
  isPluginSiteCheckSuppressed: () => false,
  withInteractiveSiteCheck: <T>(_pluginId: string, run: () => Promise<T>) =>
    run(),
}));
jest.mock('@services/plugin/fetch', () =>
  jest.requireActual('@services/plugin/fetch'),
);

const PLUGIN_ID = 'test-plugin';
const NOVEL_PATH = '/novel';
const NETWORK_ERROR = 'Network request failed';

const parseNovel = jest.fn();
const parsePage = jest.fn();

const useSource = (options: { paged: boolean }) =>
  (getPlugin as jest.Mock).mockReturnValue({
    parseNovel,
    ...(options.paged ? { parsePage } : {}),
  });

const sourceChapters = (count: number, page?: string): ChapterItem[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `${page ?? 'Chapter'} ${index + 1}`,
    path: `/novel/${page ?? 'chapter'}/${index + 1}`,
    ...(page ? { page } : {}),
  }));

const sourceNovel = (chapters: ChapterItem[], totalPages?: number) => ({
  name: 'Source title',
  path: NOVEL_PATH,
  summary: 'Source summary',
  chapters,
  totalPages,
});

const rows = (query: string) =>
  getTestDb().sqlite.executeSync(query).rows as Record<string, unknown>[];

const storeNovel = (totalPages = 0) =>
  insertTestNovel(getTestDb(), {
    name: 'My title',
    path: NOVEL_PATH,
    pluginId: PLUGIN_ID,
    summary: 'My notes',
    inLibrary: true,
    totalPages,
  });

const READING_STATE = {
  path: '/novel/chapter/2',
  bookmark: true,
  unread: false,
  readTime: '2025-01-02 10:00:00',
  progress: 41,
  timeSpent: 16150,
};

/** The last read chapter as saved outside the database, from a removed row. */
const savedPlace = (novelId: number) =>
  ({ id: 999, novelId, ...READING_STATE }) as ChapterInfo;

/** What the novel screen does: read the database first, fetch if that fails. */
const openNovel = async (
  options: {
    novel?: NovelInfo;
    settingsFilter?: ChapterFilterKey[];
    excludedScanlators?: string[];
    lastRead?: ChapterInfo;
  } = {},
) => {
  const service = createBootstrapService();
  const params = {
    novel: undefined,
    novelPath: NOVEL_PATH,
    pluginId: PLUGIN_ID,
    pageIndex: 0,
    settingsSort: 'positionAsc' as const,
    settingsFilter: [],
    ...options,
  };
  const stored = service.bootstrapNovelSync(params);
  const result = stored.ok ? stored : await service.bootstrapNovelAsync(params);
  return result.ok
    ? { ...result, names: result.chapters.map(chapter => chapter.name) }
    : { ...result, message: (result.error as Error | undefined)?.message };
};

describe('opening a novel stored without chapters', () => {
  beforeEach(() => {
    setupTestDatabase();
    parseNovel.mockReset();
    parsePage.mockReset();
  });

  it('fetches the chapters once when the source has no parsePage', async () => {
    useSource({ paged: false });
    parseNovel.mockResolvedValue(sourceNovel(sourceChapters(3)));
    await storeNovel();

    const names = ['Chapter 1', 'Chapter 2', 'Chapter 3'];
    expect(await openNovel()).toMatchObject({ ok: true, names });
    expect(await openNovel()).toMatchObject({ ok: true, names });

    expect(parseNovel).toHaveBeenCalledTimes(1);
    expect(rows('SELECT totalChapters, chaptersUnread FROM Novel')).toEqual([
      { totalChapters: 3, chaptersUnread: 3 },
    ]);
  });

  it('fetches the chapters when the caller passes the stored novel', async () => {
    useSource({ paged: false });
    parseNovel.mockResolvedValue(sourceNovel(sourceChapters(3)));
    await storeNovel();

    // The library, the random pick and the widget open a novel this way.
    const novel = getNovelByPath(NOVEL_PATH, PLUGIN_ID);
    expect(novel).toMatchObject({ name: 'My title', totalChapters: 0 });
    expect(await openNovel({ novel })).toMatchObject({
      ok: true,
      novel: { id: novel?.id, name: 'My title', totalChapters: 3 },
      names: ['Chapter 1', 'Chapter 2', 'Chapter 3'],
    });
    expect(parseNovel).toHaveBeenCalledTimes(1);
  });

  it('opens the first group when the source groups its chapters', async () => {
    useSource({ paged: false });
    parseNovel.mockResolvedValue(
      sourceNovel([
        ...sourceChapters(2, 'Volume 1'),
        ...sourceChapters(1, 'Volume 2'),
      ]),
    );
    await storeNovel();

    expect(await openNovel()).toMatchObject({
      ok: true,
      pages: ['Volume 1', 'Volume 2'],
      names: ['Volume 1 1', 'Volume 1 2'],
    });
  });

  it('fetches the first page when the source has parsePage', async () => {
    useSource({ paged: true });
    parseNovel.mockResolvedValue(sourceNovel([], 2));
    parsePage.mockResolvedValue({ chapters: sourceChapters(2) });
    await storeNovel(2);

    expect(await openNovel()).toMatchObject({
      ok: true,
      pages: ['1', '2'],
      names: ['Chapter 1', 'Chapter 2'],
    });
    expect(parsePage.mock.calls).toEqual([[NOVEL_PATH, '1']]);
  });

  it('offers every page when the source has more pages than were stored', async () => {
    useSource({ paged: true });
    parseNovel.mockResolvedValue(sourceNovel([], 2));
    parsePage.mockResolvedValue({ chapters: sourceChapters(2) });
    await storeNovel(0);

    expect(await openNovel()).toMatchObject({
      ok: true,
      novel: { name: 'My title', summary: 'My notes', totalPages: 2 },
      pages: ['1', '2'],
    });
  });

  it.each([{ paged: false }, { paged: true }])(
    'fetches the chapters even with a filter on (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockResolvedValue(
        sourceNovel(paged ? [] : sourceChapters(2), paged ? 2 : 0),
      );
      parsePage.mockResolvedValue({ chapters: sourceChapters(2) });
      await storeNovel(paged ? 2 : 0);

      expect(await openNovel({ settingsFilter: ['not-read'] })).toMatchObject({
        ok: true,
        names: ['Chapter 1', 'Chapter 2'],
      });
    },
  );

  it.each([{ paged: false }, { paged: true }])(
    'opens with an empty list until the source has chapters (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockResolvedValue(sourceNovel([]));
      parsePage.mockResolvedValue({ chapters: [] });
      const lastRead = { id: 7, path: '/novel/chapter/2' } as ChapterInfo;

      // Not stored yet, then stored without chapters.
      for (const opens of [1, 2]) {
        expect(await openNovel({ lastRead })).toMatchObject({
          ok: true,
          names: [],
          lastRead,
          lastReadChanged: false,
        });
        expect(parseNovel).toHaveBeenCalledTimes(opens);
      }

      parseNovel.mockResolvedValue(sourceNovel(sourceChapters(2)));
      expect(await openNovel({ lastRead })).toMatchObject({
        ok: true,
        names: ['Chapter 1', 'Chapter 2'],
        lastRead: { name: 'Chapter 2' },
      });
    },
  );

  it.each([{ paged: false }, { paged: true }])(
    'reports the network error offline and recovers online (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockRejectedValue(new Error(NETWORK_ERROR));
      parsePage.mockRejectedValue(new Error(NETWORK_ERROR));
      await storeNovel();
      const before = rows('SELECT * FROM Novel');

      expect(await openNovel()).toMatchObject({
        ok: false,
        message: NETWORK_ERROR,
      });
      expect(rows('SELECT * FROM Novel')).toEqual(before);

      parseNovel.mockResolvedValue(sourceNovel(sourceChapters(1)));
      expect(await openNovel()).toMatchObject({
        ok: true,
        names: ['Chapter 1'],
      });
    },
  );

  it('keeps the library entry, edited details and last read chapter', async () => {
    useSource({ paged: false });
    parseNovel.mockResolvedValue(sourceNovel(sourceChapters(3)));
    const novelId = await storeNovel();
    const categoryId = await insertTestCategory(getTestDb(), { name: 'Mine' });
    await insertTestNovelCategory(getTestDb(), novelId, categoryId);
    const [novelBefore] = rows('SELECT * FROM Novel');
    const categoriesBefore = rows('SELECT * FROM NovelCategory');

    const result = await openNovel({
      lastRead: { id: 999, novelId, path: '/novel/chapter/2' } as ChapterInfo,
    });

    expect(result).toMatchObject({
      ok: true,
      lastRead: { name: 'Chapter 2', path: '/novel/chapter/2' },
    });
    expect(rows('SELECT * FROM Novel')).toEqual([
      { ...novelBefore, totalChapters: 3, chaptersUnread: 3 },
    ]);
    expect(rows('SELECT * FROM NovelCategory')).toEqual(categoriesBefore);
  });

  it.each([{ paged: false }, { paged: true }])(
    'gives the last read chapter its saved reading state back (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockResolvedValue(
        sourceNovel(paged ? [] : sourceChapters(3), paged ? 2 : 0),
      );
      parsePage.mockResolvedValue({ chapters: sourceChapters(3) });
      const novelId = await storeNovel(paged ? 2 : 0);
      const lastRead = savedPlace(novelId);

      expect(await openNovel({ lastRead })).toMatchObject({
        ok: true,
        chapters: [{ progress: null }, READING_STATE, { progress: null }],
        lastRead: READING_STATE,
      });
    },
  );

  it.each([{ paged: false }, { paged: true }])(
    'keeps the saved reading state when the repair is cut short (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockResolvedValue(
        sourceNovel(paged ? [] : sourceChapters(3), paged ? 2 : 0),
      );
      parsePage.mockResolvedValue({ chapters: sourceChapters(3) });
      const novelId = await storeNovel(paged ? 2 : 0);
      const lastRead = savedPlace(novelId);

      getTestDb().sqlite.executeSync(`
        CREATE TRIGGER cut_short BEFORE UPDATE OF progress ON Chapter
        BEGIN SELECT RAISE(ABORT, 'cut short'); END`);
      expect(await openNovel({ lastRead })).toMatchObject({ ok: false });
      getTestDb().sqlite.executeSync('DROP TRIGGER cut_short');

      expect(await openNovel({ lastRead })).toMatchObject({
        ok: true,
        lastRead: READING_STATE,
      });
      expect(rows('SELECT lastReadAt, chaptersUnread FROM Novel')).toEqual([
        { lastReadAt: READING_STATE.readTime, chaptersUnread: 2 },
      ]);
    },
  );

  it.each([{ paged: false }, { paged: true }])(
    'does not mark a novel that was not stored as read (paged: $paged)',
    async ({ paged }) => {
      useSource({ paged });
      parseNovel.mockResolvedValue(
        sourceNovel(paged ? [] : sourceChapters(2), paged ? 2 : 0),
      );
      parsePage.mockResolvedValue({ chapters: sourceChapters(2) });

      expect(await openNovel({ lastRead: savedPlace(1) })).toMatchObject({
        ok: true,
        chapters: [{ progress: null }, { progress: null }],
      });
    },
  );
});

describe('opening a novel stored with chapters', () => {
  beforeEach(() => {
    setupTestDatabase();
    parseNovel.mockReset();
    parsePage.mockReset();
  });

  it('opens without fetching when every scanlator is hidden', async () => {
    useSource({ paged: false });
    const novelId = await storeNovel();
    await insertTestChapter(getTestDb(), novelId, { scanlator: 'Group A' });

    expect(await openNovel({ excludedScanlators: ['Group A'] })).toMatchObject({
      ok: true,
      names: [],
    });
    expect(parseNovel).not.toHaveBeenCalled();
  });

  it('keeps the stored reading state over the saved one', async () => {
    useSource({ paged: true });
    parsePage.mockResolvedValue({ chapters: sourceChapters(2) });
    const novelId = await storeNovel();
    await insertTestChapter(getTestDb(), novelId, {
      path: READING_STATE.path,
      scanlator: 'Group A',
      progress: 70,
    });

    await openNovel({
      excludedScanlators: ['Group A'],
      lastRead: savedPlace(novelId),
    });

    expect(parsePage).toHaveBeenCalledTimes(1);
    expect(
      rows(`SELECT progress FROM Chapter WHERE path = '${READING_STATE.path}'`),
    ).toEqual([{ progress: 70 }]);
  });
});
