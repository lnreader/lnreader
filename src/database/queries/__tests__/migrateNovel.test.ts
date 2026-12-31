/**
 * Tests for the novel migration service against a real in-memory database.
 */

import './mockDb';
import { setupTestDatabase, getTestDb } from './setup';
import {
  insertTestNovel,
  insertTestCategory,
  insertTestNovelCategory,
} from './testData';
import { fetchNovel, fetchPage } from '@services/plugin/fetch';
import { getString } from '@i18n/translations';
import {
  novelPersistence,
  type NovelPersistenceInput,
} from '@hooks/persisted/useNovel/store-helper/contracts';
import { matchChapters, migrateNovel } from '@services/migrate/migrateNovel';
import type { ChapterInfo, NovelInfo } from '@database/types';
import type { BackgroundTaskMetadata } from '@services/backgroundTasks';

jest.mock('@hooks/persisted/useSettings', () => ({
  getLibraryDefaultCategoryId: () => undefined,
}));

jest.mock('@hooks/persisted/useNovel/store-helper/contracts', () => ({
  novelPersistence: {
    copySettings: jest.fn(),
    readLastRead: jest.fn(),
    writeLastRead: jest.fn(),
  },
}));

const mockReadLastRead = novelPersistence.readLastRead as jest.Mock;
const mockWriteLastRead = novelPersistence.writeLastRead as jest.Mock;
const mockFetchNovel = fetchNovel as jest.Mock;
const mockFetchPage = fetchPage as jest.Mock;

const insertChapters = (
  novelId: number,
  count: number,
  options: { readUpTo?: number; downloaded?: number[] } = {},
) => {
  const { readUpTo = 0, downloaded = [] } = options;
  const values = Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const unread = number > readUpTo ? 1 : 0;
    const isDownloaded = downloaded.includes(number) ? 1 : 0;
    return (
      `(${novelId}, '/${novelId}/chapter/${number}', 'Chapter ${number}', ` +
      `${number}, '1', ${index}, ${unread}, ${isDownloaded})`
    );
  }).join(',');
  getTestDb().sqlite.executeSync(
    `INSERT INTO Chapter
      (novelId, path, name, chapterNumber, page, position, unread, isDownloaded)
     VALUES ${values}`,
  );
};

const getChapterRows = (novelId: number) =>
  getTestDb().sqlite.executeSync(
    'SELECT id, name, unread, bookmark, progress, readTime, timeSpent FROM Chapter WHERE novelId = ? ORDER BY position',
    [novelId],
  ).rows as {
    id: number;
    name: string;
    unread: number | null;
    bookmark: number | null;
    progress: number | null;
    readTime: string | null;
    timeSpent: number | null;
  }[];

const novelExists = (novelId: number) =>
  (
    getTestDb().sqlite.executeSync('SELECT id FROM Novel WHERE id = ?', [
      novelId,
    ]).rows as unknown[]
  ).length > 0;

const getNovelRow = (novelId: number) =>
  getTestDb().sqlite.executeSync('SELECT * FROM Novel WHERE id = ?', [novelId])
    .rows[0] as unknown as NovelInfo;

const triggerNames = () =>
  getTestDb()
    .sqlite.executeSync("SELECT name FROM sqlite_master WHERE type = 'trigger'")
    .rows.map(row => (row as { name: string }).name);

const TO_PATH = '/to/novel';

const setupNovels = async (destinationPages = 0) => {
  const testDb = getTestDb();
  const fromId = await insertTestNovel(testDb, {
    name: 'Novel',
    path: '/from/novel',
    pluginId: 'from-plugin',
    inLibrary: true,
  });
  const toId = await insertTestNovel(testDb, {
    name: 'Novel',
    path: TO_PATH,
    pluginId: 'to-plugin',
    inLibrary: false,
    totalPages: destinationPages,
  });
  return { fromId, toId };
};

const run = async (
  fromId: number,
  toId: number,
  options?: { redownloadChapters?: boolean },
) => {
  const fromNovel = getNovelRow(fromId);
  const meta: BackgroundTaskMetadata = {
    name: 'Migrate',
    isRunning: false,
    progress: undefined,
    progressText: undefined,
  };
  let latest = meta;
  const enqueue = jest.fn();
  await migrateNovel(
    {
      pluginId: 'to-plugin',
      fromNovel,
      toNovelPath: TO_PATH,
      options: {
        cover: 'current',
        metadata: 'current',
        redownloadChapters: options?.redownloadChapters ?? true,
      },
    },
    transformer => {
      latest = transformer(latest);
    },
    enqueue,
  );
  return { enqueue, meta: () => latest };
};

describe('migrateNovel', () => {
  beforeEach(() => {
    setupTestDatabase();
    jest.clearAllMocks();
    mockReadLastRead.mockReturnValue(undefined);
  });

  it('keeps all read chapters when the novel has more than 1000 chapters', async () => {
    const readCount = 2500;
    const total = readCount + 500;
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, total, { readUpTo: readCount });
    insertChapters(toId, total);

    await run(fromId, toId);

    const rows = getChapterRows(toId);
    expect(rows).toHaveLength(total);
    expect(rows.filter(row => !row.unread)).toHaveLength(readCount);
    expect(rows[readCount - 1].unread).toBe(0);
    expect(rows[readCount].unread).toBe(1);
    expect(novelExists(fromId)).toBe(false);
    expect(getNovelRow(toId).inLibrary).toBeTruthy();
  });

  it('reports read chapters that have no match in the destination', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 1500, { readUpTo: 1500 });
    insertChapters(toId, 1000);

    const { meta } = await run(fromId, toId);

    const rows = getChapterRows(toId);
    expect(rows.every(row => !row.unread)).toBe(true);
    expect(getString).toHaveBeenCalledWith(
      'browseScreen.migration.unmatchedReadChapters',
      { count: 500 },
    );
    expect(meta().completionText).toBe(
      'browseScreen.migration.unmatchedReadChapters',
    );
  });

  it('does not set a warning when every read chapter matched', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 10, { readUpTo: 10 });
    insertChapters(toId, 12);

    const { meta } = await run(fromId, toId);

    expect(meta().completionText).toBeUndefined();
    expect(getChapterRows(toId).filter(row => row.unread)).toHaveLength(2);
  });

  it('moves categories and the last-read chapter to the destination', async () => {
    const { fromId, toId } = await setupNovels();
    const categoryId = await insertTestCategory(getTestDb(), { name: 'Fav' });
    await insertTestNovelCategory(getTestDb(), fromId, categoryId);
    insertChapters(fromId, 5, { readUpTo: 3 });
    insertChapters(toId, 5);
    const fromRows = getChapterRows(fromId);
    mockReadLastRead.mockReturnValue({ id: fromRows[2].id });

    await run(fromId, toId);

    const categories = getTestDb().sqlite.executeSync(
      'SELECT novelId FROM NovelCategory WHERE categoryId = ?',
      [categoryId],
    ).rows as { novelId: number }[];
    expect(categories.map(row => row.novelId)).toEqual([toId]);
    const toRows = getChapterRows(toId);
    expect(mockWriteLastRead).toHaveBeenCalledWith(
      expect.objectContaining<Partial<NovelPersistenceInput>>({
        pluginId: 'to-plugin',
        novelPath: TO_PATH,
      }),
      expect.objectContaining({ id: toRows[2].id }),
    );
  });

  it('refuses to migrate a novel that an earlier migration already consumed', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 3, { readUpTo: 3 });
    insertChapters(toId, 3);
    const staleFromNovel = getNovelRow(fromId);
    await run(fromId, toId);
    getTestDb().sqlite.executeSync(
      `UPDATE Novel SET inLibrary = 0 WHERE id = ${toId}`,
    );

    await expect(
      migrateNovel(
        {
          pluginId: 'to-plugin',
          fromNovel: staleFromNovel,
          toNovelPath: TO_PATH,
        },
        jest.fn(),
        jest.fn(),
      ),
    ).rejects.toThrow('no longer exists');

    expect(getNovelRow(toId).inLibrary).toBeFalsy();
  });

  it('carries a pin to the destination, also when it is already in that category', async () => {
    const { fromId, toId } = await setupNovels();
    const shared = await insertTestCategory(getTestDb(), { name: 'Shared' });
    const onlySource = await insertTestCategory(getTestDb(), { name: 'Own' });
    await insertTestNovelCategory(getTestDb(), fromId, shared);
    await insertTestNovelCategory(getTestDb(), fromId, onlySource);
    await insertTestNovelCategory(getTestDb(), toId, shared);
    getTestDb().sqlite.executeSync(
      'UPDATE NovelCategory SET pinned = 1 WHERE novelId = ?',
      [fromId],
    );
    insertChapters(fromId, 2);
    insertChapters(toId, 2);

    await run(fromId, toId);

    const rows = getTestDb().sqlite.executeSync(
      'SELECT novelId, categoryId, pinned FROM NovelCategory ORDER BY categoryId',
    ).rows as { novelId: number; categoryId: number; pinned: number }[];
    expect(rows).toEqual([
      { novelId: toId, categoryId: shared, pinned: 1 },
      { novelId: toId, categoryId: onlySource, pinned: 1 },
    ]);
  });

  it('keeps the destination in a category it already shares with the source', async () => {
    const { fromId, toId } = await setupNovels();
    const shared = await insertTestCategory(getTestDb(), { name: 'Shared' });
    const onlySource = await insertTestCategory(getTestDb(), { name: 'Own' });
    await insertTestNovelCategory(getTestDb(), fromId, shared);
    await insertTestNovelCategory(getTestDb(), fromId, onlySource);
    await insertTestNovelCategory(getTestDb(), toId, shared);
    insertChapters(fromId, 2);
    insertChapters(toId, 2);

    await run(fromId, toId);

    const rows = getTestDb().sqlite.executeSync(
      'SELECT novelId, categoryId FROM NovelCategory ORDER BY categoryId',
    ).rows as { novelId: number; categoryId: number }[];
    expect(rows).toEqual([
      { novelId: toId, categoryId: shared },
      { novelId: toId, categoryId: onlySource },
    ]);
    expect(novelExists(fromId)).toBe(false);
  });

  it('queues only matched downloaded chapters for re-download', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 5, { downloaded: [1, 3, 5] });
    insertChapters(toId, 3);

    const { enqueue } = await run(fromId, toId);

    expect(enqueue).toHaveBeenCalledTimes(1);
    const task = enqueue.mock.calls[0][0];
    expect(task.name).toBe('DOWNLOAD_CHAPTER');
    expect(
      task.data.chapters.map((c: { chapterName: string }) => c.chapterName),
    ).toEqual(['Chapter 1', 'Chapter 3']);
  });

  it('leaves the source novel and its progress untouched when the destination cannot be loaded', async () => {
    const testDb = getTestDb();
    const fromId = await insertTestNovel(testDb, {
      name: 'Novel',
      path: '/from/novel',
      pluginId: 'from-plugin',
      inLibrary: true,
    });
    insertChapters(fromId, 20, { readUpTo: 20 });
    mockFetchNovel.mockRejectedValueOnce(new Error('network down'));

    await expect(
      migrateNovel(
        {
          pluginId: 'to-plugin',
          fromNovel: getNovelRow(fromId),
          toNovelPath: TO_PATH,
        },
        jest.fn(),
        jest.fn(),
      ),
    ).rejects.toThrow('network down');

    expect(novelExists(fromId)).toBe(true);
    expect(getChapterRows(fromId).every(row => !row.unread)).toBe(true);
  });

  it('rolls back everything when a write inside the migration fails', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 10, { readUpTo: 10 });
    insertChapters(toId, 10);
    getTestDb().sqlite.executeSync(
      `CREATE TRIGGER fail_chapter_update BEFORE UPDATE OF unread ON Chapter
       WHEN NEW.novelId = ${toId} AND NEW.name = 'Chapter 7'
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    );

    await expect(run(fromId, toId)).rejects.toThrow('forced failure');

    expect(novelExists(fromId)).toBe(true);
    expect(getChapterRows(fromId).every(row => !row.unread)).toBe(true);
    expect(getChapterRows(toId).every(row => row.unread)).toBe(true);
    expect(getNovelRow(toId).inLibrary).toBeFalsy();
    expect(triggerNames()).toEqual(
      expect.arrayContaining([
        'update_novel_stats_on_update',
        'update_novel_stats_on_delete',
      ]),
    );
  });

  it('preserves NULL read and bookmark flags and copies progress', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 2);
    insertChapters(toId, 2);
    getTestDb().sqlite.executeSync(
      `UPDATE Chapter SET unread = NULL, bookmark = NULL WHERE novelId = ${fromId} AND name = 'Chapter 1'`,
    );
    getTestDb().sqlite.executeSync(
      `UPDATE Chapter SET bookmark = 1, progress = 40, readTime = '2024-01-01 00:00:00' WHERE novelId = ${fromId} AND name = 'Chapter 2'`,
    );

    await run(fromId, toId);

    const [first, second] = getChapterRows(toId);
    expect([first.unread, first.bookmark]).toEqual([null, null]);
    expect(second.bookmark).toBeTruthy();
    expect(second.progress).toBe(40);
    expect(second.readTime).toBe('2024-01-01 00:00:00');
  });

  it.each([
    [60000, 0, 60000],
    [60000, 15000, 75000],
    [60000, null, 60000],
    [null, 15000, 15000],
  ])(
    'combines reading time for matched chapters (%s ms into %s ms)',
    async (source, destination, expected) => {
      const { fromId, toId } = await setupNovels();
      insertChapters(fromId, 1);
      insertChapters(toId, 1);
      const { sqlite } = getTestDb();
      sqlite.executeSync('UPDATE Chapter SET timeSpent = ? WHERE novelId = ?', [
        source,
        fromId,
      ]);
      sqlite.executeSync('UPDATE Chapter SET timeSpent = ? WHERE novelId = ?', [
        destination,
        toId,
      ]);

      await run(fromId, toId);

      expect(getChapterRows(toId)[0].timeSpent).toBe(expected);
    },
  );

  it('removes the source chapters and refreshes the destination counters', async () => {
    const { fromId, toId } = await setupNovels();
    insertChapters(fromId, 5, { readUpTo: 3 });
    insertChapters(toId, 5);

    await run(fromId, toId);

    expect(getChapterRows(fromId)).toHaveLength(0);
    expect(
      (getNovelRow(toId) as unknown as { chaptersUnread: number })
        .chaptersUnread,
    ).toBe(2);
    expect(triggerNames()).toEqual(
      expect.arrayContaining([
        'update_novel_stats_on_update',
        'update_novel_stats_on_delete',
      ]),
    );
  });
  it('keeps progress saved while the destination was being fetched', async () => {
    const testDb = getTestDb();
    const fromId = await insertTestNovel(testDb, {
      name: 'Novel',
      path: '/from/novel',
      pluginId: 'from-plugin',
      inLibrary: true,
    });
    insertChapters(fromId, 3);
    mockFetchNovel.mockImplementationOnce(async () => {
      testDb.sqlite.executeSync(
        'UPDATE Chapter SET unread = 0, progress = 100 WHERE novelId = ?',
        [fromId],
      );
      return {
        path: TO_PATH,
        name: 'Novel',
        totalPages: 1,
        chapters: [1, 2, 3].map(number => ({
          path: `/to/chapter/${number}`,
          name: `Chapter ${number}`,
          chapterNumber: number,
        })),
      };
    });

    await run(fromId, 0);

    const toId = (
      testDb.sqlite.executeSync('SELECT id FROM Novel WHERE path = ?', [
        TO_PATH,
      ]).rows[0] as { id: number }
    ).id;
    const rows = getChapterRows(toId);
    expect(rows).toHaveLength(3);
    expect(rows.every(row => row.unread === 0 && row.progress === 100)).toBe(
      true,
    );
  });

  it('loads destination pages that were never opened before matching', async () => {
    const { fromId, toId } = await setupNovels(3);
    insertChapters(fromId, 6, { readUpTo: 6 });
    insertChapters(toId, 2);
    const page = (first: number) => ({
      chapters: [first, first + 1].map(number => ({
        path: `/to/chapter/${number}`,
        name: `Chapter ${number}`,
        chapterNumber: number,
      })),
    });
    mockFetchPage.mockResolvedValueOnce(page(3)).mockResolvedValueOnce(page(5));

    const { meta } = await run(fromId, toId);

    expect(mockFetchPage.mock.calls.map(call => call[2])).toEqual(['2', '3']);
    const rows = getChapterRows(toId);
    expect(rows).toHaveLength(6);
    expect(rows.every(row => row.unread === 0)).toBe(true);
    expect(meta().completionText).toBeUndefined();
  });

  it('aborts without touching the source when a destination page fails to load', async () => {
    const { fromId, toId } = await setupNovels(2);
    insertChapters(fromId, 4, { readUpTo: 4 });
    insertChapters(toId, 2);
    mockFetchPage.mockRejectedValueOnce(new Error('page down'));

    await expect(run(fromId, toId)).rejects.toThrow('page down');

    expect(novelExists(fromId)).toBe(true);
    expect(getChapterRows(fromId).every(row => row.unread === 0)).toBe(true);
    expect(getChapterRows(toId).every(row => row.unread === 1)).toBe(true);
  });

  // Reading progress is never deleted unmatched: the destination's chapters are
  // loaded first, or the migration stops with the source novel untouched and
  // gives the reason.
  describe('when the destination has no stored chapters', () => {
    const sourceChapters = (first: number, last: number) =>
      Array.from({ length: last - first + 1 }, (_, index) => ({
        path: `/to/chapter/${first + index}`,
        name: `Chapter ${first + index}`,
        chapterNumber: first + index,
      }));

    const setupReadSource = async (destinationPages = 0) => {
      const { fromId, toId } = await setupNovels(destinationPages);
      insertChapters(fromId, 4, { readUpTo: 3 });
      getTestDb().sqlite.executeSync(
        `UPDATE Chapter SET bookmark = 1, progress = 41, timeSpent = 60000,
                readTime = '2026-12-01 20:15:00'
         WHERE novelId = ? AND name = 'Chapter 3'`,
        [fromId],
      );
      return { fromId, toId };
    };

    const readingState = (novelId: number) =>
      getChapterRows(novelId).map(({ id: _id, ...state }) => state);

    const deleteNovel = (novelId: number) =>
      getTestDb().sqlite.executeSync('DELETE FROM Novel WHERE id = ?', [
        novelId,
      ]);

    const allRows = (novelId: number) => ({
      novel: getNovelRow(novelId),
      chapters: getTestDb().sqlite.executeSync(
        'SELECT * FROM Chapter WHERE novelId = ? ORDER BY id',
        [novelId],
      ).rows,
    });

    afterEach(() => {
      mockFetchNovel.mockReset();
      mockFetchPage.mockReset();
    });

    it('fetches the chapters first and moves the reading state to them', async () => {
      const { fromId, toId } = await setupReadSource();
      mockFetchNovel.mockResolvedValue({
        path: TO_PATH,
        name: 'Novel',
        chapters: sourceChapters(1, 5),
      });

      await run(fromId, toId);

      expect(mockFetchNovel).toHaveBeenCalledWith('to-plugin', TO_PATH);
      const untouched = {
        bookmark: 0,
        progress: null,
        readTime: null,
        timeSpent: 0,
      };
      expect(readingState(toId)).toEqual([
        { name: 'Chapter 1', unread: 0, ...untouched },
        { name: 'Chapter 2', unread: 0, ...untouched },
        {
          name: 'Chapter 3',
          unread: 0,
          bookmark: 1,
          progress: 41,
          readTime: '2026-12-01 20:15:00',
          timeSpent: 60000,
        },
        { name: 'Chapter 4', unread: 1, ...untouched },
        { name: 'Chapter 5', unread: 1, ...untouched },
      ]);
      expect(novelExists(fromId)).toBe(false);
    });

    it.each([
      ['with the novel', 'a stored', sourceChapters(1, 2), ['2']],
      ['only by page', 'a stored', [], ['1', '2']],
      ['only by page', 'a new', [], ['1', '2']],
    ])(
      'loads every page of a source that lists its first page %s, for %s destination',
      async (_, destination, chapters, pages) => {
        const { fromId, toId } = await setupReadSource();
        if (destination === 'a new') {
          deleteNovel(toId);
        }
        mockFetchNovel.mockResolvedValue({
          path: TO_PATH,
          name: 'Novel',
          totalPages: 2,
          chapters,
        });
        mockFetchPage.mockImplementation(async (_plugin, _path, page) => ({
          chapters: page === '1' ? sourceChapters(1, 2) : sourceChapters(3, 4),
        }));

        await run(fromId, toId);

        expect(mockFetchPage.mock.calls.map(call => call[2])).toEqual(pages);
        const { id, totalPages } = getTestDb().sqlite.executeSync(
          'SELECT id, totalPages FROM Novel WHERE path = ?',
          [TO_PATH],
        ).rows[0] as { id: number; totalPages: number };
        expect(getChapterRows(id).map(row => row.unread)).toEqual([0, 0, 0, 1]);
        expect(totalPages).toBe(2);
      },
    );

    it('loads the remaining pages when it is tried again after a page failed', async () => {
      const { fromId, toId } = await setupReadSource();
      mockFetchNovel.mockResolvedValue({
        path: TO_PATH,
        name: 'Novel',
        totalPages: 2,
        chapters: sourceChapters(1, 2),
      });
      mockFetchPage.mockRejectedValueOnce(new Error('page down'));
      const before = allRows(fromId);

      await expect(run(fromId, toId)).rejects.toThrow('page down');
      expect(allRows(fromId)).toEqual(before);

      mockFetchPage.mockResolvedValueOnce({ chapters: sourceChapters(3, 4) });
      await run(fromId, toId);

      expect(getChapterRows(toId).map(row => row.unread)).toEqual([0, 0, 0, 1]);
    });

    it('leaves the source novel untouched when the fetch fails', async () => {
      const { fromId, toId } = await setupReadSource();
      mockFetchNovel.mockRejectedValue(new Error('network down'));
      const before = allRows(fromId);

      await expect(run(fromId, toId)).rejects.toThrow('network down');

      expect(allRows(fromId)).toEqual(before);
    });

    it.each(['a stored', 'a new'])(
      'stops with a reason when the source lists no chapters for %s destination',
      async destination => {
        const { fromId, toId } = await setupReadSource();
        if (destination === 'a new') {
          deleteNovel(toId);
        }
        mockFetchNovel.mockResolvedValue({
          path: TO_PATH,
          name: 'Novel',
          chapters: [],
        });
        const before = allRows(fromId);

        await expect(run(fromId, toId)).rejects.toThrow(
          'browseScreen.migration.noDestinationChapters',
        );

        expect(allRows(fromId)).toEqual(before);
      },
    );
  });
});

describe('matchChapters', () => {
  const chapter = (id: number, chapterNumber: number | null): ChapterInfo =>
    ({ id, name: `c${id}`, chapterNumber }) as ChapterInfo;

  it('pairs chapters by number regardless of input order or gaps', () => {
    const matches = matchChapters(
      'Novel',
      [chapter(1, 3), chapter(2, 1), chapter(3, 2)],
      'Novel',
      [chapter(10, 2), chapter(11, 3), chapter(12, 4)],
    );

    expect(matches.map(m => [m.from.id, m.to.id])).toEqual([
      [3, 10],
      [1, 11],
    ]);
  });

  it('never pairs the same chapter twice', () => {
    const matches = matchChapters(
      'Novel',
      [chapter(1, 1), chapter(2, 2)],
      'Novel',
      [chapter(10, 1), chapter(11, 2)],
    );

    expect(new Set(matches.map(m => m.from.id)).size).toBe(matches.length);
    expect(new Set(matches.map(m => m.to.id)).size).toBe(matches.length);
  });

  it('keeps chapter 0 as a valid number', () => {
    const matches = matchChapters(
      'Novel',
      [chapter(1, 0), chapter(2, 1)],
      'Novel',
      [chapter(10, 1)],
    );

    expect(matches.map(m => [m.from.id, m.to.id])).toEqual([[2, 10]]);
  });

  it('never pairs chapters without a number', () => {
    const unnumbered = (id: number, chapterNumber: number | null) =>
      ({ id, name: 'Prologue', chapterNumber }) as ChapterInfo;

    const matches = matchChapters(
      'Novel',
      [unnumbered(1, -1), unnumbered(2, null), chapter(3, 1)],
      'Novel',
      [unnumbered(10, -1), unnumbered(11, null), chapter(12, 1)],
    );

    expect(matches.map(m => [m.from.id, m.to.id])).toEqual([[3, 12]]);
  });

  it('does not modify its inputs', () => {
    const from = [chapter(1, 2), chapter(2, 1)];
    const to = [chapter(10, 2), chapter(11, 1)];

    matchChapters('Novel', from, 'Novel', to);

    expect(from.map(c => [c.id, c.chapterNumber])).toEqual([
      [1, 2],
      [2, 1],
    ]);
    expect(to.map(c => [c.id, c.chapterNumber])).toEqual([
      [10, 2],
      [11, 1],
    ]);
  });
});
