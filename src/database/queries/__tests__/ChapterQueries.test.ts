/**
 * Tests for ChapterQueries
 *
 * These tests use a real in-memory database to verify actual data returned by queries.
 */

import './mockDb';
import { setupTestDatabase, getTestDb, teardownTestDatabase } from './setup';
import { insertTestNovel, insertTestChapter, clearAllTables } from './testData';
import { chapterSchema } from '@database/schema';
import { eq } from 'drizzle-orm';
import { updateNovelSchedule } from '@services/updates/novelSchedule';
import NativeFile from '@modules/native-file';
import dayjs from 'dayjs';

import {
  markChapterRead,
  markChaptersRead,
  markChapterUnread,
  markChaptersUnread,
  markAllChaptersRead,
  markAllChaptersUnread,
  getNovelChapters,
  getAllNovelChapters,
  getUnreadNovelChapters,
  getAllUndownloadedChapters,
  getAllUndownloadedAndUnreadChapters,
  getChapter,
  getChapterByPath,
  getChapterByPathSync,
  getLastReadChapter,
  getLastReadChapterSync,
  getCustomPages,
  getPageChapters,
  getPageChapterIds,
  getChapterCount,
  getChapterCountSync,
  getPageChaptersBatched,
  getPrevChapter,
  getNextChapter,
  getDownloadedChapters,
  getDownloadsOverview,
  getNovelDownloadedChapters,
  getDownloadedChapterIds,
  getUpdatedOverviewFromDb,
  getDetailedUpdatesFromDb,
  getGroupedUpdateChaptersQuery,
  isChapterDownloaded,
  bookmarkChapter,
  bookmarkChapters,
  insertChapters,
  refreshChapterList,
  deleteChapter,
  deleteChapters,
  deleteDownloads,
  deleteReadChaptersFromDb,
  updateChapterProgress,
  updateChapterProgressByIds,
  markPreviuschaptersRead,
  markPreviousChaptersUnread,
  clearUpdates,
  getFirstUnreadChapter,
  getNovelScanlators,
  getNovelScanlatorsSync,
  increaseTimeSpent,
} from '../ChapterQueries';

describe('ChapterQueries', () => {
  beforeEach(() => {
    const testDb = setupTestDatabase();
    clearAllTables(testDb);
  });

  afterAll(() => {
    teardownTestDatabase();
  });

  describe('markChapterRead', () => {
    it('should mark chapter as read', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        unread: true,
      });

      await markChapterRead(chapterId);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.unread).toBe(false);
    });
  });

  describe('markChapterUnread', () => {
    it('should mark chapter as unread', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        unread: false,
      });

      await markChapterUnread(chapterId);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.unread).toBe(true);
    });
  });

  describe('bookmarkChapter', () => {
    it('should bookmark a chapter', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        bookmark: false,
      });

      await bookmarkChapter(chapterId);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.bookmark).toBe(true);
    });
  });

  describe('bookmarkChapters', () => {
    it('should toggle multiple chapters by id', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        bookmark: false,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        bookmark: true,
      });

      await bookmarkChapters([chapterId1, chapterId2]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters.find(c => c.id === chapterId1)?.bookmark).toBe(true);
      expect(chapters.find(c => c.id === chapterId2)?.bookmark).toBe(false);
    });
  });

  describe('getNovelChapters', () => {
    it('should return all chapters for a novel', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { name: 'Chapter 1' });
      await insertTestChapter(testDb, novelId, { name: 'Chapter 2' });

      const result = await getNovelChapters(novelId);

      expect(result).toHaveLength(2);
      expect(result.map(c => c.name)).toContain('Chapter 1');
      expect(result.map(c => c.name)).toContain('Chapter 2');
    });
  });

  describe('getAllNovelChapters', () => {
    it('returns every chapter, beyond the 1000-row UI query limit', async () => {
      const testDb = getTestDb();
      // No Novel row is needed for this selector test. Keeping the id orphaned
      // also avoids running aggregate-stat triggers 1001 times during setup.
      const novelId = 123456;

      const values = Array.from(
        { length: 1001 },
        (_, position) =>
          `(${novelId}, '/chapter/${position + 1}', ` +
          `'Chapter ${position + 1}', ${position + 1}, '1', ${position})`,
      ).join(',');
      testDb.sqlite.executeSync(
        `INSERT INTO Chapter
          (novelId, path, name, chapterNumber, page, position)
         VALUES ${values}`,
      );

      expect(await getNovelChapters(novelId)).toHaveLength(1000);

      const chapterIds = await getPageChapterIds(novelId, [], '1');
      expect(chapterIds).toHaveLength(1001);

      await markChaptersRead(chapterIds);
      expect(
        (await getPageChapters(novelId, undefined, [], '1')).every(
          chapter => !chapter.unread,
        ),
      ).toBe(true);

      const allChapters = await getAllNovelChapters(novelId);
      expect(allChapters).toHaveLength(1001);
      expect(allChapters.at(-1)?.name).toBe('Chapter 1001');
    });
  });

  describe('filtered batches after a bulk write', () => {
    it('continues without a gap once the loaded range is re-read', async () => {
      const testDb = getTestDb();
      const novelId = 123457;
      const values = Array.from(
        { length: 1500 },
        (_, position) =>
          `(${novelId}, '/chapter/${position + 1}', ` +
          `'Chapter ${position + 1}', ${position + 1}, '1', ${position})`,
      ).join(',');
      testDb.sqlite.executeSync(
        `INSERT INTO Chapter
          (novelId, path, name, chapterNumber, page, position)
         VALUES ${values}`,
      );
      const filter = ['not-read'] as const;
      const loaded = await getPageChaptersBatched(
        novelId,
        'positionAsc',
        [...filter],
        '1',
        0,
      );

      await markChaptersRead(loaded.slice(0, 100).map(c => c.id));

      // Without re-reading, the next offset skips chapters 1001-1100.
      const staleNext = await getPageChaptersBatched(
        novelId,
        'positionAsc',
        [...filter],
        '1',
        1,
      );
      expect(staleNext[0].name).toBe('Chapter 1101');

      const reloaded = await getPageChapters(
        novelId,
        'positionAsc',
        [...filter],
        '1',
        undefined,
        1000,
      );
      const next = await getPageChaptersBatched(
        novelId,
        'positionAsc',
        [...filter],
        '1',
        1,
      );
      expect(reloaded.concat(next).map(c => c.name)).toEqual(
        Array.from({ length: 1400 }, (_, i) => `Chapter ${i + 101}`),
      );
    });
  });

  describe('markChaptersRead', () => {
    it('should mark multiple chapters as read', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        unread: true,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        unread: true,
      });

      await markChaptersRead([chapterId1, chapterId2]);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      expect(chapter1?.unread).toBe(false);
      expect(chapter2?.unread).toBe(false);
    });

    it('should handle empty array', async () => {
      await expect(markChaptersRead([])).resolves.not.toThrow();
    });

    it('should handle already read chapters', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        unread: false,
      });

      await markChaptersRead([chapterId]);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.unread).toBe(false);
    });
  });

  describe('markChaptersUnread', () => {
    it('should mark multiple chapters as unread', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        unread: false,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        unread: false,
      });

      await markChaptersUnread([chapterId1, chapterId2]);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      expect(chapter1?.unread).toBe(true);
      expect(chapter2?.unread).toBe(true);
    });

    it('should handle empty array', async () => {
      await expect(markChaptersUnread([])).resolves.not.toThrow();
    });
  });

  describe('markAllChaptersRead', () => {
    it('should mark all chapters as read for a novel', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: true });
      await insertTestChapter(testDb, novelId, { unread: true });
      await insertTestChapter(testDb, novelId, { unread: true });

      await markAllChaptersRead(novelId);

      const chapters = await getNovelChapters(novelId);
      expect(chapters.every(c => c.unread === false)).toBe(true);
    });

    it('should handle novel with no chapters', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await expect(markAllChaptersRead(novelId)).resolves.not.toThrow();
    });

    it('should update chaptersUnread for every selected novel and keep the update trigger', async () => {
      const testDb = getTestDb();
      const getChaptersUnread = (id: number) =>
        testDb.sqlite.executeSync(
          'SELECT chaptersUnread FROM Novel WHERE id = ?',
          [id],
        ).rows[0]?.chaptersUnread;

      const novelA = await insertTestNovel(testDb, { inLibrary: true });
      const novelB = await insertTestNovel(testDb, { inLibrary: true });
      const untouched = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelA, {
        unread: true,
      });
      await insertTestChapter(testDb, novelA, { unread: true });
      await insertTestChapter(testDb, novelB, { unread: true });
      await insertTestChapter(testDb, untouched, { unread: true });

      await markAllChaptersRead([novelA, novelB]);

      expect(getChaptersUnread(novelA)).toBe(0);
      expect(getChaptersUnread(novelB)).toBe(0);
      expect(getChaptersUnread(untouched)).toBe(1);
      const untouchedChapters = await getNovelChapters(untouched);
      expect(untouchedChapters.every(c => c.unread === true)).toBe(true);

      await markAllChaptersUnread([novelA, novelB]);

      expect(getChaptersUnread(novelA)).toBe(2);
      expect(getChaptersUnread(novelB)).toBe(1);

      await testDb.drizzleDb
        .update(chapterSchema)
        .set({ unread: false })
        .where(eq(chapterSchema.id, chapterId))
        .run();

      expect(getChaptersUnread(novelA)).toBe(1);
    });

    it('should roll back and keep the update trigger when a statement fails', async () => {
      const testDb = getTestDb();
      const getTriggers = () =>
        (
          testDb.sqlite.executeSync(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
          ).rows as { name: string }[]
        ).map(row => row.name);
      const triggersBefore = getTriggers();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: true });
      testDb.sqlite.executeSync(
        "CREATE TRIGGER fail_novel_update BEFORE UPDATE ON Novel BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
      );

      try {
        await expect(markAllChaptersRead(novelId)).rejects.toThrow();
        await expect(markAllChaptersUnread(novelId)).rejects.toThrow();
      } finally {
        testDb.sqlite.executeSync('DROP TRIGGER fail_novel_update');
      }

      expect(getTriggers()).toEqual(triggersBefore);
      const chapters = await getNovelChapters(novelId);
      expect(chapters.every(c => c.unread === true)).toBe(true);
    });

    it('should handle an empty selection', async () => {
      await expect(markAllChaptersRead([])).resolves.not.toThrow();
      await expect(markAllChaptersUnread([])).resolves.not.toThrow();
    });
  });

  describe('markAllChaptersUnread', () => {
    it('should mark all chapters as unread for a novel', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: false });
      await insertTestChapter(testDb, novelId, { unread: false });

      await markAllChaptersUnread(novelId);

      const chapters = await getNovelChapters(novelId);
      expect(chapters.every(c => c.unread === true)).toBe(true);
    });

    it('should reset reading progress when marking all chapters unread (issue #1431)', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        unread: false,
        progress: 96,
      });
      await insertTestChapter(testDb, novelId, {
        unread: false,
        progress: 100,
      });

      await markAllChaptersUnread(novelId);

      const chapters = await getNovelChapters(novelId);
      expect(chapters.every(c => c.unread === true)).toBe(true);
      expect(chapters.every(c => (c.progress ?? 0) === 0)).toBe(true);
    });
  });

  describe('insertChapters', () => {
    it('should handle empty array', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await expect(insertChapters(novelId, [])).resolves.not.toThrow();
    });

    it('should insert single chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1',
          releaseTime: '2024-01-01',
          chapterNumber: 1,
          page: '1',
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].name).toBe('Chapter 1');
      expect(chapters[0].position).toBe(0);
    });

    it('should insert scanlator string and array correctly', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1',
          scanlator: 'Translator Team A',
        },
        {
          path: '/chapter/2',
          name: 'Chapter 2',
          scanlator: ['Group X', 'Group Y', ''],
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(2);
      expect(chapters[0].scanlator).toBe('Translator Team A');
      expect(chapters[1].scanlator).toBe('Group X, Group Y');
    });

    it('should insert multiple chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1',
          chapterNumber: 1,
          page: '1',
        },
        {
          path: '/chapter/2',
          name: 'Chapter 2',
          chapterNumber: 2,
          page: '1',
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(2);
      expect(chapters[0].position).toBe(0);
      expect(chapters[1].position).toBe(1);
    });

    it('should handle conflict resolution (on conflict update)', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1',
          chapterNumber: 1,
          page: '1',
        },
      ]);

      // Insert again with updated name
      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1 Updated',
          chapterNumber: 1,
          page: '1',
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].name).toBe('Chapter 1 Updated');
    });

    it('should assign default chapter name when missing', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: '', // Empty name to test default behavior
          chapterNumber: 1,
          page: '1',
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters[0].name).toBe('Chapter 1');
    });

    it('should force page override option when inserting chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(
        novelId,
        [
          {
            path: '/chapter/1',
            name: 'Chapter 1',
            page: '99',
          },
        ],
        { page: '2' },
      );

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].page).toBe('2');
    });

    it('should set updatedTime when touchUpdatedTime is enabled on insert', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(
        novelId,
        [
          {
            path: '/chapter/1',
            name: 'Chapter 1',
          },
        ],
        { touchUpdatedTime: true },
      );

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].updatedTime).not.toBeNull();
    });

    it('should set releaseTime to null when preferNullReleaseTime is enabled', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertChapters(
        novelId,
        [
          {
            path: '/chapter/1',
            name: 'Chapter 1',
          },
        ],
        { preferNullReleaseTime: true },
      );

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].releaseTime).toBeNull();
    });

    it('should backfill chapterNumber with index fallback over existing null', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      await insertTestChapter(testDb, novelId, {
        path: '/chapter/1',
        chapterNumber: null,
      });

      await insertChapters(novelId, [
        {
          path: '/chapter/1',
          name: 'Chapter 1',
        },
      ]);

      const chapters = await getNovelChapters(novelId);
      expect(chapters).toHaveLength(1);
      expect(chapters[0].chapterNumber).toBe(1);
      expect(chapters[0].chapterNumber).not.toBeNull();
    });

    describe('library update (touchUpdatedTime)', () => {
      const ISO = '2024-03-05T10:20:30.000Z';
      const touch = { touchUpdatedTime: true };

      it('fills an empty releaseTime without marking the chapter updated', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { inLibrary: true });
        await insertTestChapter(testDb, novelId, {
          path: '/chapter/1',
          name: 'Chapter 1',
          releaseTime: '',
          chapterNumber: 1,
        });

        await insertChapters(
          novelId,
          [{ path: '/chapter/1', name: 'Chapter 1', releaseTime: ISO }],
          touch,
        );

        const [chapter] = await getNovelChapters(novelId);
        expect(chapter.releaseTime).toBe(ISO);
        expect(chapter.updatedTime).toBeNull();
      });

      it('keeps the stored releaseTime when the incoming one is empty', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { inLibrary: true });
        await insertTestChapter(testDb, novelId, {
          path: '/chapter/1',
          name: 'Chapter 1',
          releaseTime: ISO,
          chapterNumber: 1,
        });

        await insertChapters(
          novelId,
          [{ path: '/chapter/1', name: 'Chapter 1', releaseTime: '' }],
          touch,
        );

        const [chapter] = await getNovelChapters(novelId);
        expect(chapter.releaseTime).toBe(ISO);
        expect(chapter.updatedTime).toBeNull();
      });

      it('does not mark position/page/chapterNumber changes as updated', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { inLibrary: true });
        await insertTestChapter(testDb, novelId, {
          path: '/chapter/1',
          name: 'Chapter 1',
          chapterNumber: 7,
          position: 5,
          page: '3',
        });

        await insertChapters(
          novelId,
          [{ path: '/chapter/1', name: 'Chapter 1', chapterNumber: 1 }],
          touch,
        );

        const [chapter] = await getNovelChapters(novelId);
        expect(chapter.position).toBe(0);
        expect(chapter.page).toBe('1');
        expect(chapter.chapterNumber).toBe(1);
        expect(chapter.updatedTime).toBeNull();
      });

      it('marks only new and renamed chapters as updated', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { inLibrary: true });
        await insertTestChapter(testDb, novelId, {
          path: '/chapter/1',
          name: 'Chapter 1',
          chapterNumber: 1,
          position: 0,
        });
        await insertTestChapter(testDb, novelId, {
          path: '/chapter/2',
          name: 'Chapter 2 🔒',
          chapterNumber: 2,
          position: 1,
        });

        await insertChapters(
          novelId,
          [
            { path: '/chapter/1', name: 'Chapter 1', releaseTime: ISO },
            { path: '/chapter/2', name: 'Chapter 2' },
            { path: '/chapter/3', name: 'Chapter 3' },
          ],
          touch,
        );

        const chapters = await getNovelChapters(novelId);
        const updated = Object.fromEntries(
          chapters.map(c => [c.path, c.updatedTime]),
        );
        expect(updated['/chapter/1']).toBeNull();
        expect(updated['/chapter/2']).not.toBeNull();
        expect(updated['/chapter/3']).not.toBeNull();
      });

      it('schedules from the completed rename batch when a refresh overlaps', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { fetchInterval: -7 });
        for (const path of ['/chapter/1', '/chapter/2']) {
          await insertTestChapter(testDb, novelId, { path, name: 'Locked' });
        }
        const lastUpdate = new Date();
        lastUpdate.setDate(lastUpdate.getDate() - 6);
        testDb.sqlite.executeSync(
          'UPDATE Novel SET lastUpdatedAt = ? WHERE id = ?',
          [lastUpdate.toISOString(), novelId],
        );

        let marksApplied!: () => void;
        let resumeBatch!: () => void;
        let scheduleQueued!: () => void;
        const marked = new Promise<void>(resolve => {
          marksApplied = resolve;
        });
        const resume = new Promise<void>(resolve => {
          resumeBatch = resolve;
        });
        const queued = new Promise<void>(resolve => {
          scheduleQueued = resolve;
        });
        const transaction = testDb.sqlite.transaction.bind(testDb.sqlite);
        const write = testDb.dbManager.write.bind(testDb.dbManager);
        const batch = jest
          .spyOn(testDb.sqlite, 'transaction')
          .mockImplementationOnce(run =>
            transaction(tx =>
              run({
                ...tx,
                execute: async (query, params) => {
                  const result = await tx.execute(query, params);
                  if (query.startsWith('UPDATE Chapter')) {
                    marksApplied();
                    await resume;
                  }
                  return result;
                },
              }),
            ),
          );
        const schedule = jest
          .spyOn(testDb.dbManager, 'write')
          .mockImplementationOnce(fn => {
            const result = write(fn);
            scheduleQueued();
            return result;
          });
        try {
          const rename = insertChapters(
            novelId,
            [
              { path: '/chapter/1', name: 'Unlocked 1' },
              { path: '/chapter/2', name: 'Unlocked 2' },
            ],
            touch,
          );
          await marked;
          const refresh = updateNovelSchedule(novelId, { manual: true });
          await queued;
          resumeBatch();
          await Promise.all([rename, refresh]);

          const novel = testDb.sqlite.executeSync(
            'SELECT lastUpdatedAt, nextUpdate FROM Novel WHERE id = ?',
            [novelId],
          ).rows[0];
          if (typeof novel.lastUpdatedAt !== 'string') {
            throw new Error('The rename batch must set lastUpdatedAt');
          }
          const next = new Date(novel.lastUpdatedAt);
          next.setHours(0, 0, 0, 0);
          next.setDate(next.getDate() + 7);
          expect(novel.nextUpdate).toBe(next.toISOString());
        } finally {
          resumeBatch();
          batch.mockRestore();
          schedule.mockRestore();
        }
      });

      it('recounts the novel once for several rename batches', async () => {
        const { sqlite } = getTestDb();
        const novelId = await insertTestNovel(getTestDb());
        const chapters = Array.from({ length: 501 }, (_, index) => ({
          path: `/chapter/${index}`,
          name: `Locked ${index}`,
        }));
        await insertChapters(novelId, chapters, touch);

        sqlite.executeSync('CREATE TABLE recounts (novelId INTEGER)');
        sqlite.executeSync(
          `CREATE TRIGGER log_recount AFTER UPDATE OF lastUpdatedAt ON Novel
           BEGIN INSERT INTO recounts VALUES (NEW.id); END`,
        );
        try {
          await insertChapters(
            novelId,
            chapters.map(({ path }) => ({ path, name: `Unlocked ${path}` })),
            touch,
          );
          expect(sqlite.executeSync('SELECT * FROM recounts').rows).toEqual([
            { novelId },
          ]);
        } finally {
          sqlite.executeSync('DROP TRIGGER log_recount');
          sqlite.executeSync('DROP TABLE recounts');
        }
      });

      it('rolls back a failed rename batch and preserves reader state after retry', async () => {
        const testDb = getTestDb();
        const novelId = await insertTestNovel(testDb, { inLibrary: true });
        const readId = await insertTestChapter(testDb, novelId, {
          path: '/chapter/1',
          name: 'Locked 1',
          unread: false,
          bookmark: true,
          progress: 40,
          isDownloaded: true,
          readTime: ISO,
        });
        const unreadId = await insertTestChapter(testDb, novelId, {
          path: '/chapter/2',
          name: 'Locked 2',
          unread: true,
        });
        const getNovelStats = () =>
          testDb.sqlite.executeSync(
            'SELECT chaptersUnread, chaptersDownloaded, lastReadAt, lastUpdatedAt FROM Novel WHERE id = ?',
            [novelId],
          ).rows[0];
        const renamed = [
          { path: '/chapter/1', name: 'Unlocked 1' },
          { path: '/chapter/2', name: 'Unlocked 2' },
        ];

        testDb.sqlite.executeSync(
          `CREATE TRIGGER fail_rename_stats BEFORE UPDATE OF lastUpdatedAt ON Novel
           BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
        );
        try {
          await expect(
            insertChapters(novelId, renamed, touch),
          ).rejects.toThrow();
        } finally {
          testDb.sqlite.executeSync('DROP TRIGGER fail_rename_stats');
        }
        expect(await getChapter(readId)).toMatchObject({
          name: 'Locked 1',
          updatedTime: null,
        });

        await insertChapters(novelId, renamed, touch);

        expect(await getChapter(readId)).toMatchObject({
          name: 'Unlocked 1',
          unread: false,
          bookmark: true,
          progress: 40,
          isDownloaded: true,
          readTime: ISO,
          updatedTime: expect.any(String),
        });
        expect(await getChapter(unreadId)).toMatchObject({
          name: 'Unlocked 2',
          unread: true,
          updatedTime: expect.any(String),
        });
        expect(getNovelStats()).toEqual({
          chaptersUnread: 1,
          chaptersDownloaded: 1,
          lastReadAt: ISO,
          lastUpdatedAt: expect.any(String),
        });

        await markChapterRead(unreadId);
        expect(getNovelStats()).toMatchObject({ chaptersUnread: 0 });
      });
    });
  });

  describe('refreshChapterList', () => {
    it('saves the newer listing after an earlier legacy save reaches its batch', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const listing = [
        { path: '/chapter/1', name: 'Chapter 1', releaseTime: '2025-02-01' },
        { path: '/chapter/2', name: 'Chapter 2' },
      ];
      await insertChapters(novelId, listing);

      let reachBatch = () => {};
      const reachedBatch = new Promise<void>(resolve => {
        reachBatch = resolve;
      });
      let resume = () => {};
      const held = new Promise<void>(resolve => {
        resume = resolve;
      });
      const batch = testDb.dbManager.batch.bind(testDb.dbManager);
      const hold = jest
        .spyOn(testDb.dbManager, 'batch')
        .mockImplementationOnce(async (rows, prepare) => {
          reachBatch();
          await held;
          return batch(rows, prepare);
        });

      const older = refreshChapterList(novelId, [
        { ...listing[0], releaseTime: '2025-01-01' },
      ]);
      try {
        await Promise.race([reachedBatch, older]);
        const newer = refreshChapterList(novelId, listing);
        await Promise.race([
          newer,
          new Promise<void>(resolve => setTimeout(resolve, 50)),
        ]);
        resume();
        await expect(Promise.all([older, newer])).resolves.toEqual([[], []]);
      } finally {
        resume();
        hold.mockRestore();
      }

      expect(await getNovelChapters(novelId)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/chapter/1',
            releaseTime: '2025-02-01',
            updatedTime: null,
          }),
        ]),
      );
    });

    it('reports new paths once and puts the latest batch inserts first in Updates', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const existing = [
        { path: '/chapter/1', name: 'Chapter 1' },
        { path: '/chapter/2', name: 'Chapter 2' },
      ];
      await insertChapters(novelId, existing);
      const added = Array.from({ length: 400 }, (_, index) => ({
        path: `/chapter/${index + 3}`,
        name: `Chapter ${index + 3}`,
      }));
      const listing = [
        ...existing.map(chapter => ({
          ...chapter,
          name: chapter.name + ' revised',
        })),
        ...added,
      ];

      await expect(refreshChapterList(novelId, listing)).resolves.toEqual(
        added.map(chapter => chapter.path),
      );
      await expect(refreshChapterList(novelId, listing)).resolves.toEqual([]);

      const detailed = await getDetailedUpdatesFromDb(novelId);
      const [{ updateDate: date }] = await getUpdatedOverviewFromDb();
      const grouped = await getGroupedUpdateChaptersQuery([
        [novelId, date],
      ]).all();
      const latest = ['/chapter/402', '/chapter/401', '/chapter/400'];
      expect(detailed.slice(0, 3).map(chapter => chapter.path)).toEqual(latest);
      expect(grouped.slice(0, 3).map(chapter => chapter.path)).toEqual(latest);
      expect(
        detailed.filter(chapter => chapter.name.endsWith(' revised')),
      ).toHaveLength(2);
    });

    it('writes only the changed rows of a listing', async () => {
      const { sqlite } = getTestDb();
      const novelId = await insertTestNovel(getTestDb());
      const listing = [
        { path: '/chapter/1', name: 'Chapter 1' },
        { path: '/chapter/2', name: 'Chapter 2' },
      ];
      await refreshChapterList(novelId, listing);

      sqlite.executeSync('CREATE TABLE writes (path TEXT)');
      sqlite.executeSync(
        `CREATE TRIGGER log_chapter_write AFTER UPDATE ON Chapter
         BEGIN INSERT INTO writes VALUES (NEW.path); END`,
      );
      sqlite.executeSync(
        `CREATE TRIGGER log_novel_write AFTER UPDATE ON Novel
         BEGIN INSERT INTO writes VALUES (NEW.path); END`,
      );
      const getWrites = () => sqlite.executeSync('SELECT * FROM writes').rows;
      try {
        await refreshChapterList(novelId, listing);
        expect(getWrites()).toEqual([]);

        const [first, second] = listing;
        await refreshChapterList(novelId, [
          first,
          { ...second, scanlator: 'Group' },
        ]);
        expect(getWrites()).toEqual([{ path: '/chapter/2' }]);
      } finally {
        sqlite.executeSync('DROP TRIGGER log_chapter_write');
        sqlite.executeSync('DROP TRIGGER log_novel_write');
        sqlite.executeSync('DROP TABLE writes');
      }
    });

    it('rolls back a failed merge and saves the next refresh of the same novel', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const listing = [
        { path: '/chapter/1', name: 'Chapter 1' },
        { path: '/chapter/2', name: 'Chapter 2' },
      ];
      await insertChapters(novelId, listing);
      testDb.sqlite.executeSync(
        `CREATE TRIGGER fail_chapter_merge BEFORE UPDATE OF name ON Chapter
         WHEN NEW.name = 'Failed chapter'
         BEGIN SELECT RAISE(ABORT, 'forced merge failure'); END`,
      );

      try {
        const [failure, next] = await Promise.allSettled([
          refreshChapterList(novelId, [
            { ...listing[0], name: 'Failed chapter' },
            { ...listing[1], name: 'Also fails' },
          ]),
          refreshChapterList(novelId, [
            { ...listing[0], releaseTime: '2025-02-01' },
            listing[1],
          ]),
        ]);
        expect(failure).toMatchObject({ status: 'rejected' });
        expect(next).toEqual({ status: 'fulfilled', value: [] });
        expect(await getNovelChapters(novelId)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: '/chapter/1',
              name: 'Chapter 1',
              releaseTime: '2025-02-01',
              updatedTime: null,
            }),
            expect.objectContaining({
              path: '/chapter/2',
              name: 'Chapter 2',
              updatedTime: null,
            }),
          ]),
        );
      } finally {
        testDb.sqlite.executeSync('DROP TRIGGER fail_chapter_merge');
      }
    });
  });

  describe('deleteChapter', () => {
    it('should delete chapter and update isDownloaded flag', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'test-plugin',
      });
      const chapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });

      await deleteChapter('test-plugin', novelId, chapterId);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.isDownloaded).toBe(false);
    });
  });

  describe('deleteChapters', () => {
    it('should handle empty array', async () => {
      await expect(deleteChapters('test-plugin', 1, [])).resolves.not.toThrow();
    });

    it('should delete multiple chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'test-plugin',
      });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });

      const chapters = await getNovelChapters(novelId);
      const chapter1b = chapters.find(c => c.id === chapterId1);
      const chapter2b = chapters.find(c => c.id === chapterId2);
      expect(chapter1b?.isDownloaded).toBe(true);
      expect(chapter2b?.isDownloaded).toBe(true);
      await deleteChapters('test-plugin', novelId, [chapterId1, chapterId2]);

      const updatedChapters = await getNovelChapters(novelId);
      const chapter1a = updatedChapters.find(c => c.id === chapterId1);
      const chapter2a = updatedChapters.find(c => c.id === chapterId2);
      expect(chapter1a?.isDownloaded).toBe(false);
      expect(chapter2a?.isDownloaded).toBe(false);
    });
  });

  describe('deleteDownloads', () => {
    it('should handle empty array', async () => {
      await expect(deleteDownloads([])).resolves.not.toThrow();
    });

    it('removes downloads from every novel when no chapters are passed', async () => {
      const db = getTestDb();
      const first = await insertTestNovel(db);
      const second = await insertTestNovel(db);
      await insertTestChapter(db, first, { isDownloaded: true });
      await insertTestChapter(db, second, { isDownloaded: true });
      const unread = await insertTestChapter(db, second, {
        isDownloaded: false,
      });

      await deleteDownloads();

      expect(await getDownloadsOverview()).toEqual([]);
      expect(await getNovelChapters(second)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: unread })]),
      );
    });

    it('should delete multiple downloads', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'test-plugin',
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });
      const untouchedChapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });

      const chapters = await getNovelChapters(novelId);
      const downloadedChapters = chapters.filter(
        c => c.isDownloaded && c.id !== untouchedChapterId,
      );
      await deleteDownloads(
        downloadedChapters.map(c => ({
          id: c.id,
          novelId,
          pluginId: 'test-plugin',
        })) as any,
      );

      const updatedChapters = await getNovelChapters(novelId);
      expect(
        updatedChapters
          .filter(c => c.id !== untouchedChapterId)
          .every(c => c.isDownloaded === false),
      ).toBe(true);
      expect(
        updatedChapters.find(c => c.id === untouchedChapterId)?.isDownloaded,
      ).toBe(true);
    });
  });

  describe('deleteReadChaptersFromDb', () => {
    it('should delete only read downloaded chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'test-plugin',
      });
      const readDownloadedId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        unread: false,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        unread: true, // Unread, should not be deleted
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: false,
        unread: false, // Not downloaded, should not be deleted
      });

      await deleteReadChaptersFromDb();

      const chapters = await getNovelChapters(novelId);
      const deletedChapter = chapters.find(c => c.id === readDownloadedId);
      expect(deletedChapter?.isDownloaded).toBe(false);
    });
  });

  describe('imported (local) novels', () => {
    const insertLocalNovelWithChapters = async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'local',
        isLocal: true,
      });
      const readChapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        unread: false,
      });
      const unreadChapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });
      return { novelId, chapterIds: [readChapterId, unreadChapterId] };
    };

    const allChaptersDownloaded = async (novelId: number) =>
      (await getNovelChapters(novelId)).every(chapter => chapter.isDownloaded);

    beforeEach(() => {
      jest.mocked(NativeFile.unlink).mockClear();
    });

    it('deleteChapter leaves an imported chapter in place', async () => {
      const { novelId, chapterIds } = await insertLocalNovelWithChapters();

      await deleteChapter('local', novelId, chapterIds[0]);

      expect(await allChaptersDownloaded(novelId)).toBe(true);
      expect(NativeFile.unlink).not.toHaveBeenCalled();
    });

    it('deleteChapters leaves imported chapters in place', async () => {
      const { novelId, chapterIds } = await insertLocalNovelWithChapters();

      await deleteChapters('local', novelId, chapterIds);

      expect(await allChaptersDownloaded(novelId)).toBe(true);
      expect(NativeFile.unlink).not.toHaveBeenCalled();
    });

    it('deleteDownloads skips imported chapters', async () => {
      const { novelId, chapterIds } = await insertLocalNovelWithChapters();

      await deleteDownloads();
      await deleteDownloads(
        chapterIds.map(id => ({ id, novelId, pluginId: 'local' })),
      );

      expect(await allChaptersDownloaded(novelId)).toBe(true);
      expect(NativeFile.unlink).not.toHaveBeenCalled();
    });

    it('deleteReadChaptersFromDb skips imported chapters', async () => {
      const { novelId } = await insertLocalNovelWithChapters();

      await deleteReadChaptersFromDb();

      expect(await allChaptersDownloaded(novelId)).toBe(true);
      expect(NativeFile.unlink).not.toHaveBeenCalled();
    });

    it('are not listed as downloads', async () => {
      await insertLocalNovelWithChapters();

      expect(await getDownloadsOverview()).toEqual([]);
      expect(await getDownloadedChapters()).toEqual([]);
    });
  });

  describe('updateChapterProgress', () => {
    it('should update chapter progress', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        progress: null,
      });

      await updateChapterProgress(chapterId, 50);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.progress).toBe(50);
    });
  });

  describe('updateChapterProgressByIds', () => {
    it('should handle empty array', async () => {
      await expect(updateChapterProgressByIds([], 50)).resolves.not.toThrow();
    });

    it('should update progress for multiple chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId);
      const chapterId2 = await insertTestChapter(testDb, novelId);

      await updateChapterProgressByIds([chapterId1, chapterId2], 75);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      expect(chapter1?.progress).toBe(75);
      expect(chapter2?.progress).toBe(75);
    });
  });

  describe('markPreviuschaptersRead', () => {
    it('should mark previous chapters as read', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 1,
      });
      const chapterId3 = await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 2,
      });

      await markPreviuschaptersRead(chapterId2, novelId);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      const chapter3 = chapters.find(c => c.id === chapterId3);
      expect(chapter1?.unread).toBe(false);
      expect(chapter2?.unread).toBe(false);
      expect(chapter3?.unread).toBe(true);
    });
  });

  describe('markPreviousChaptersUnread', () => {
    it('should mark previous chapters as unread', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        unread: false,
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        unread: false,
        position: 1,
      });
      const chapterId3 = await insertTestChapter(testDb, novelId, {
        unread: false,
        position: 2,
      });

      await markPreviousChaptersUnread(chapterId2, novelId);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      const chapter3 = chapters.find(c => c.id === chapterId3);
      expect(chapter1?.unread).toBe(true);
      expect(chapter2?.unread).toBe(true);
      expect(chapter3?.unread).toBe(false);
    });

    it('should reset reading progress when marking previous chapters unread', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        unread: false,
        progress: 80,
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        unread: false,
        progress: 100,
        position: 1,
      });
      const chapterId3 = await insertTestChapter(testDb, novelId, {
        unread: false,
        progress: 45,
        position: 2,
      });

      await markPreviousChaptersUnread(chapterId2, novelId);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      const chapter3 = chapters.find(c => c.id === chapterId3);
      expect(chapter1?.unread).toBe(true);
      expect(chapter2?.unread).toBe(true);
      expect(chapter3?.unread).toBe(false);
      expect(chapter1?.progress).toBe(0);
      expect(chapter2?.progress).toBe(0);
      expect(chapter3?.progress).toBe(45);
    });
  });

  describe('clearUpdates', () => {
    it('should clear update timestamps and preserve the update trigger', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01',
      });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-02',
      });

      await clearUpdates();

      const chapters = await getNovelChapters(novelId);
      expect(chapters.every(c => c.updatedTime === null)).toBe(true);
      expect(
        testDb.sqlite.executeSync(
          'SELECT lastUpdatedAt FROM Novel WHERE id = ?',
          [novelId],
        ).rows[0]?.lastUpdatedAt,
      ).toBeNull();

      await testDb.drizzleDb
        .update(chapterSchema)
        .set({ updatedTime: '2024-02-01' })
        .where(eq(chapterSchema.id, chapterId))
        .run();

      expect(
        testDb.sqlite.executeSync(
          'SELECT lastUpdatedAt FROM Novel WHERE id = ?',
          [novelId],
        ).rows[0]?.lastUpdatedAt,
      ).toBe('2024-02-01');
    });
  });

  describe('getCustomPages', () => {
    it('should return distinct pages for a novel', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { page: '1' });
      await insertTestChapter(testDb, novelId, { page: '2' });
      await insertTestChapter(testDb, novelId, { page: '2' }); // Duplicate

      const result = await getCustomPages(novelId);

      expect(result).toHaveLength(2);
      expect(result.map(r => r.page)).toContain('1');
      expect(result.map(r => r.page)).toContain('2');
    });

    it('should return empty array when no pages', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });

      const result = await getCustomPages(novelId);

      expect(result).toHaveLength(0);
    });
  });

  describe('getUnreadNovelChapters', () => {
    it('should return only unread chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: true });
      await insertTestChapter(testDb, novelId, { unread: false });
      await insertTestChapter(testDb, novelId, { unread: true });

      const result = await getUnreadNovelChapters(novelId);

      expect(result).toHaveLength(2);
      expect(result.every(c => c.unread === true)).toBe(true);
    });

    it('should return empty array when no unread chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: false });

      const result = await getUnreadNovelChapters(novelId);

      expect(result).toHaveLength(0);
    });
  });

  describe('getAllUndownloadedChapters', () => {
    it('should return only undownloaded chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { isDownloaded: false });
      await insertTestChapter(testDb, novelId, { isDownloaded: true });
      await insertTestChapter(testDb, novelId, { isDownloaded: false });

      const result = await getAllUndownloadedChapters(novelId);

      expect(result).toHaveLength(2);
      expect(result.every(c => c.isDownloaded === false)).toBe(true);
    });

    it('returns chapters in reading order', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { position: 3 });
      await insertTestChapter(testDb, novelId, { position: 1 });
      await insertTestChapter(testDb, novelId, { position: 2 });

      const result = await getAllUndownloadedChapters(novelId);

      expect(result.map(chapter => chapter.position)).toEqual([1, 2, 3]);
    });
  });

  describe('getAllUndownloadedAndUnreadChapters', () => {
    it('should return chapters that are both undownloaded and unread', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: false,
        unread: true,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        unread: true,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: false,
        unread: false,
      });

      const result = await getAllUndownloadedAndUnreadChapters(novelId);

      expect(result).toHaveLength(1);
      expect(result[0].isDownloaded).toBe(false);
      expect(result[0].unread).toBe(true);
    });

    it('returns unread chapters in reading order', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { position: 5, unread: true });
      await insertTestChapter(testDb, novelId, { position: 2, unread: true });

      const result = await getAllUndownloadedAndUnreadChapters(novelId);

      expect(result.map(chapter => chapter.position)).toEqual([2, 5]);
    });
  });

  describe('getChapter', () => {
    it('should return a single chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        name: 'Test Chapter',
      });

      const result = await getChapter(chapterId);

      expect(result).toBeDefined();
      expect(result?.name).toBe('Test Chapter');
    });

    it('should return undefined for non-existent chapter', async () => {
      const result = await getChapter(999);

      expect(result).toBeUndefined();
    });
  });

  describe('getPageChapters', () => {
    it('should return chapters for a specific page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { page: '1' });
      await insertTestChapter(testDb, novelId, { page: '2' });
      await insertTestChapter(testDb, novelId, { page: '1' });

      const result = await getPageChapters(novelId, undefined, undefined, '1');

      expect(result).toHaveLength(2);
      expect(result.every(c => c.page === '1')).toBe(true);
    });

    it('should handle limit and offset', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { page: '1', position: 0 });
      await insertTestChapter(testDb, novelId, { page: '1', position: 1 });
      await insertTestChapter(testDb, novelId, { page: '1', position: 2 });

      const result = await getPageChapters(
        novelId,
        undefined,
        undefined,
        '1',
        1,
        1,
      );

      expect(result).toHaveLength(1);
    });
  });

  describe('getChapterCount', () => {
    it('should return correct chapter count for a page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { page: '1' });
      await insertTestChapter(testDb, novelId, { page: '1' });
      await insertTestChapter(testDb, novelId, { page: '2' });

      const result = await getChapterCount(novelId, '1');

      expect(result).toBe(2);
    });

    it('should return filtered count when filter is provided', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        unread: true,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        unread: false,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        unread: true,
      });

      const total = await getChapterCount(novelId, '1');
      expect(total).toBe(3);

      const unreadOnly = await getChapterCount(novelId, '1', ['not-read']);
      expect(unreadOnly).toBe(2);

      const readOnly = await getChapterCount(novelId, '1', ['read']);
      expect(readOnly).toBe(1);
    });

    it('should return total count when no filter is provided', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        unread: true,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        unread: false,
      });

      const result = await getChapterCount(novelId, '1');
      expect(result).toBe(2);

      const noFilter = await getChapterCount(novelId, '1', undefined);
      expect(noFilter).toBe(2);

      const emptyFilter = await getChapterCount(novelId, '1', []);
      expect(emptyFilter).toBe(2);
    });
  });

  describe('getPageChaptersBatched', () => {
    it('keeps the requested page, sort order and scanlator exclusions', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      await insertTestChapter(testDb, novelId, { page: '1', position: 0 });
      await insertTestChapter(testDb, novelId, { page: '2', position: 1 });
      await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 2,
        scanlator: 'Excluded',
      });
      await insertTestChapter(testDb, novelId, { page: '2', position: 3 });

      const chapters = await getPageChaptersBatched(
        novelId,
        'positionDesc',
        undefined,
        '2',
        0,
        ['Excluded'],
      );
      expect(chapters.map(chapter => chapter.position)).toEqual([3, 1]);
    });
  });

  describe('chapter neighbors', () => {
    it('limits rows transferred by both neighbor lookups to one', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      for (let position = 0; position < 5; position++) {
        await insertTestChapter(testDb, novelId, { position });
      }
      const client = testDb.sqlite as typeof testDb.sqlite & {
        executeRawAsync: typeof testDb.sqlite.executeRaw;
      };
      const executeRaw = jest.spyOn(client, 'executeRawAsync');
      try {
        expect((await getNextChapter(novelId, 0, '1'))?.position).toBe(1);
        expect((await getPrevChapter(novelId, 4, '1'))?.position).toBe(3);
        expect(executeRaw).toHaveBeenCalledTimes(2);
        for (const call of executeRaw.mock.calls) {
          expect(call[0]).toMatch(/limit \?/i);
          expect(call[1]?.at(-1)).toBe(1);
        }
        for (const result of executeRaw.mock.results) {
          expect(await result.value).toHaveLength(1);
        }
      } finally {
        executeRaw.mockRestore();
      }
    });

    it('returns no neighbor before the first or after the last chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      await insertTestChapter(testDb, novelId, { page: '1', position: 0 });
      await insertTestChapter(testDb, novelId, { page: '2', position: 1 });

      expect(await getPrevChapter(novelId, 0, '1')).toBeUndefined();
      expect(await getNextChapter(novelId, 1, '2')).toBeUndefined();
    });

    it('breaks duplicate position ties by id in the navigation direction', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const firstId = await insertTestChapter(testDb, novelId, { position: 1 });
      const secondId = await insertTestChapter(testDb, novelId, {
        position: 1,
      });

      expect((await getNextChapter(novelId, 0, '1'))?.id).toBe(firstId);
      expect((await getPrevChapter(novelId, 2, '1'))?.id).toBe(secondId);
      expect(await getNextChapter(novelId, 1, '1')).toBeUndefined();
      expect(await getPrevChapter(novelId, 1, '1')).toBeUndefined();
    });

    it('preserves numeric-looking page comparisons and integer page ordering', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const page1 = await insertTestChapter(testDb, novelId, { page: '1' });
      const page02 = await insertTestChapter(testDb, novelId, { page: '02' });
      const page2 = await insertTestChapter(testDb, novelId, { page: '2' });
      const page10 = await insertTestChapter(testDb, novelId, { page: '10' });

      // The cast parameter gives comparisons numeric affinity: '02' and '2'
      // compare equally, and page 10 sorts after page 2.
      expect((await getPrevChapter(novelId, 0, '2'))?.id).toBe(page1);
      expect((await getPrevChapter(novelId, 0, '10'))?.id).toBe(page2);
      expect((await getNextChapter(novelId, 0, '02'))?.id).toBe(page10);
      expect((await getPrevChapter(novelId, 0, '02'))?.id).toBe(page1);
      expect((await getNextChapter(novelId, 0, '1'))?.id).toBe(page02);
    });

    it('preserves integer-cast behavior for source-defined page labels', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      await insertTestChapter(testDb, novelId, {
        page: 'Volume A',
        position: 2,
      });
      const chapterId = await insertTestChapter(testDb, novelId, {
        page: 'Volume B',
        position: 0,
      });

      // Labels cast to zero, so existing eligibility treats both as later
      // pages and sorting resolves their equal page casts by position.
      expect(await getPrevChapter(novelId, 1, 'Volume A')).toBeUndefined();
      expect((await getNextChapter(novelId, 1, 'Volume A'))?.id).toBe(
        chapterId,
      );
    });

    it('skips excluded chapters at the previous page boundary', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb);
      const chapterId = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
        scanlator: null,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
        scanlator: 'Excluded',
      });

      expect((await getPrevChapter(novelId, 0, '2', ['Excluded']))?.id).toBe(
        chapterId,
      );
    });
  });

  describe('getPrevChapter', () => {
    it('should return previous chapter in same page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
      });

      const result = await getPrevChapter(novelId, 1, '1');

      expect(result).toBeDefined();
      expect(result?.position).toBe(0);
    });

    it('should return previous chapter from previous page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 0,
      });

      const result = await getPrevChapter(novelId, 0, '2');

      expect(result).toBeDefined();
      expect(result?.page).toBe('1');
    });
    it('should return previous chapter from the same page and not the previous one', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 1,
      });

      const result = await getPrevChapter(novelId, 1, '2');

      expect(result?.id).toBe(chapterId2);
    });

    it('should exclude chapters with scanlators in excludedScanlators list', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
        scanlator: 'Scan A',
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
        scanlator: 'Scan B',
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 2,
        scanlator: 'Scan C',
      });

      // From chapter 3, previous should be chapter 2 (Scan B) if nothing excluded
      const resultNormal = await getPrevChapter(novelId, 2, '1');
      expect(resultNormal?.id).toBe(chapterId2);

      // From chapter 3, previous should be chapter 1 (Scan A) if Scan B is excluded
      const resultExcludeB = await getPrevChapter(novelId, 2, '1', ['Scan B']);
      expect(resultExcludeB?.id).toBe(chapterId1);

      // From chapter 3, previous should be undefined if both Scan B and Scan A are excluded
      const resultExcludeBoth = await getPrevChapter(novelId, 2, '1', [
        'Scan B',
        'Scan A',
      ]);
      expect(resultExcludeBoth).toBeUndefined();
    });
  });

  describe('getNextChapter', () => {
    it('should return next chapter in same page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
      });

      const result = await getNextChapter(novelId, 0, '1');

      expect(result).toBeDefined();
      expect(result?.position).toBe(1);
    });

    it('should return next chapter from next page', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 0,
      });

      const result = await getNextChapter(novelId, 0, '1');

      expect(result?.id).toBe(chapterId2);
    });
    it('should return next chapter from the same page and not the next one', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 0,
      });

      const result = await getNextChapter(novelId, 0, '1');

      expect(result?.id).toBe(chapterId2);
    });
    it('should return next chapter from the same page and not the 10th one', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        page: '10',
        position: 0,
      });

      const result = await getNextChapter(novelId, 0, '1');

      expect(result?.id).toBe(chapterId2);
    });

    it('should exclude chapters with scanlators in excludedScanlators list', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
        scanlator: 'Scan A',
      });
      const chapterId2 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 1,
        scanlator: 'Scan B',
      });
      const chapterId3 = await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 2,
        scanlator: 'Scan C',
      });

      // From chapter 1, next should be chapter 2 (Scan B) if nothing excluded
      const resultNormal = await getNextChapter(novelId, 0, '1');
      expect(resultNormal?.id).toBe(chapterId2);

      // From chapter 1, next should be chapter 3 (Scan C) if Scan B is excluded
      const resultExcludeB = await getNextChapter(novelId, 0, '1', ['Scan B']);
      expect(resultExcludeB?.id).toBe(chapterId3);

      // From chapter 1, next should be undefined if both Scan B and Scan C are excluded
      const resultExcludeBoth = await getNextChapter(novelId, 0, '1', [
        'Scan B',
        'Scan C',
      ]);
      expect(resultExcludeBoth).toBeUndefined();
    });

    it('should cross page boundaries when the first chapter of the next page is excluded', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        page: '1',
        position: 0,
      });
      // Page 2, position 0 is excluded scanlator
      await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 0,
        scanlator: 'Scan A',
      });
      // Page 2, position 1 is not excluded
      const nextPageChapter1 = await insertTestChapter(testDb, novelId, {
        page: '2',
        position: 1,
        scanlator: 'Scan B',
      });

      const result = await getNextChapter(novelId, 0, '1', ['Scan A']);
      expect(result?.id).toBe(nextPageChapter1);
    });
  });

  it('loads only the requested update dates for each novel in newest-first order', async () => {
    const db = getTestDb();
    const novel = await insertTestNovel(db);
    const other = await insertTestNovel(db);
    const localDay = (time: string) => dayjs(time).format('YYYY-MM-DD');
    const day = localDay('2026-11-20T11:00:00Z');
    const previousDay = localDay('2026-11-19T11:00:00Z');
    const morning = await insertTestChapter(db, novel, {
      updatedTime: '2026-11-20T11:00:00Z',
    });
    const evening = await insertTestChapter(db, novel, {
      updatedTime: '2026-11-20T11:30:00Z',
    });
    await insertTestChapter(db, novel, { updatedTime: '2026-11-21T11:00:00Z' });
    await insertTestChapter(db, other, { updatedTime: '2026-11-20T11:00:00Z' });
    const otherUpdate = await insertTestChapter(db, other, {
      updatedTime: '2026-11-19T11:00:00Z',
    });

    const rows = await getGroupedUpdateChaptersQuery([
      [novel, day],
      [other, previousDay],
    ]).all();

    expect(rows.map(({ id, updateDate }) => [id, updateDate])).toEqual([
      [evening, day],
      [morning, day],
      [otherUpdate, previousDay],
    ]);
  });

  it('groups updates by the local day of their UTC timestamp', async () => {
    const db = getTestDb();
    const novel = await insertTestNovel(db);
    // 20:10 on Dec 7 in the pinned test zone (jest.config.js), Dec 8 in UTC.
    const utcChapter = await insertTestChapter(db, novel, {
      updatedTime: '2026-12-08T04:10:00.000Z',
    });
    const legacyChapter = await insertTestChapter(db, novel, {
      updatedTime: '2026-12-01 23:30:00',
    });

    const overview = await getUpdatedOverviewFromDb();
    expect(overview.map(({ updateDate }) => updateDate)).toEqual([
      '2026-12-07',
      '2026-12-01',
    ]);
    expect(
      (await getDetailedUpdatesFromDb(novel, false, '2026-12-07')).map(
        c => c.id,
      ),
    ).toEqual([utcChapter]);
    expect(
      (await getDetailedUpdatesFromDb(novel, false, '2026-12-01')).map(
        c => c.id,
      ),
    ).toEqual([legacyChapter]);
  });

  it('loads chapter details only for singleton downloads and requested novels', async () => {
    const db = getTestDb();
    const single = await insertTestNovel(db);
    const multiple = await insertTestNovel(db);
    const noDownloads = await insertTestNovel(db);
    const singleChapter = await insertTestChapter(db, single, {
      isDownloaded: true,
    });
    const firstChapter = await insertTestChapter(db, multiple, {
      isDownloaded: true,
    });
    const secondChapter = await insertTestChapter(db, multiple, {
      isDownloaded: true,
    });
    await insertTestChapter(db, multiple, { isDownloaded: false });
    await insertTestChapter(db, noDownloads, { isDownloaded: false });

    expect(await getDownloadsOverview()).toEqual([
      expect.objectContaining({
        novel: expect.objectContaining({ id: single }),
        count: 1,
        chapter: expect.objectContaining({
          id: singleChapter,
          isDownloaded: true,
        }),
      }),
      expect.objectContaining({
        novel: expect.objectContaining({ id: multiple }),
        count: 2,
        chapter: null,
      }),
    ]);
    expect(
      (await getDownloadedChapters([multiple])).map(chapter => chapter.id),
    ).toEqual([firstChapter, secondChapter]);
  });

  describe('getDownloadedChapters', () => {
    it('should return all downloaded chapters with novel info', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, {
        inLibrary: true,
        pluginId: 'test-plugin',
        name: 'Test Novel',
      });
      await insertTestChapter(testDb, novelId, { isDownloaded: true });
      await insertTestChapter(testDb, novelId, { isDownloaded: false });

      const result = await getDownloadedChapters();

      expect(result.length).toBeGreaterThanOrEqual(1);
      expect(result[0].isDownloaded).toBe(true);
      expect(result[0].pluginId).toBe('test-plugin');
    });
  });

  describe('getDownloadedChapterIds', () => {
    it("returns only the novel's downloaded chapter ids", async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const otherNovelId = await insertTestNovel(testDb, { inLibrary: true });
      const downloaded = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });
      await insertTestChapter(testDb, novelId, { isDownloaded: false });
      await insertTestChapter(testDb, otherNovelId, { isDownloaded: true });

      expect(await getDownloadedChapterIds(novelId)).toEqual([downloaded]);
    });
  });

  describe('getNovelDownloadedChapters', () => {
    it('should return downloaded chapters in page and position order', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        page: '10',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        page: '2',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        page: '1',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
        page: '2',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        isDownloaded: false,
        page: '1',
        position: 0,
      });

      const result = await getNovelDownloadedChapters(novelId);

      expect(result.map(chapter => [chapter.page, chapter.position])).toEqual([
        ['1', 1],
        ['2', 0],
        ['2', 1],
        ['10', 1],
      ]);
    });

    it('should apply a range to the ordered downloaded chapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        name: 'Chapter 1',
        isDownloaded: true,
        page: '1',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        name: 'Chapter 2',
        isDownloaded: true,
        page: '1',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        name: 'Chapter 3',
        isDownloaded: true,
        page: '2',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        name: 'Chapter 4',
        isDownloaded: true,
        page: '2',
        position: 1,
      });

      const result = await getNovelDownloadedChapters(novelId, 2, 3);

      expect(result.map(chapter => chapter.name)).toEqual([
        'Chapter 2',
        'Chapter 3',
      ]);
    });
  });

  describe('getUpdatedOverviewFromDb', () => {
    it('should return update overview grouped by novel and date', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01 10:00:00',
      });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01 11:00:00',
      });

      const result = await getUpdatedOverviewFromDb();

      expect(result.length).toBeGreaterThanOrEqual(1);
      expect(result[0]?.inLibrary).toBe(true);
    });
  });

  describe('getDetailedUpdatesFromDb', () => {
    it('should return detailed updates for a novel', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01',
      });

      const result = await getDetailedUpdatesFromDb(novelId);

      expect(result.length).toBeGreaterThanOrEqual(1);
    });

    it('should filter by onlyDownloadableChapters', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01',
        isDownloaded: true,
      });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01',
        isDownloaded: false,
      });

      const result = await getDetailedUpdatesFromDb(novelId, true);

      expect(result.every(c => c.isDownloaded === true)).toBe(true);
    });

    it('should filter updates by their overview date', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01 10:00:00',
      });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-02 10:00:00',
      });

      const result = await getDetailedUpdatesFromDb(
        novelId,
        false,
        '2024-01-01',
      );

      expect(result).toHaveLength(1);
      expect(result[0]?.updatedTime).toBe('2024-01-01 10:00:00');
    });

    it('should limit detailed updates to the newest results', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01 10:00:00',
      });
      await insertTestChapter(testDb, novelId, {
        updatedTime: '2024-01-01 11:00:00',
      });

      const result = await getDetailedUpdatesFromDb(
        novelId,
        false,
        '2024-01-01',
        1,
      );

      expect(result).toHaveLength(1);
      expect(result[0]?.updatedTime).toBe('2024-01-01 11:00:00');
    });
  });

  describe('isChapterDownloaded', () => {
    it('should return true for downloaded chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: true,
      });

      const result = isChapterDownloaded(chapterId);
      expect(result).toBe(true);
    });

    it('should return false for non-downloaded chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        isDownloaded: false,
      });

      const result = isChapterDownloaded(chapterId);
      expect(result).toBe(false);
    });
  });

  describe('getFirstUnreadChapter', () => {
    it('should return first unread chapter', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { unread: false, position: 0 });
      const chapterId = await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 1,
      });
      await insertTestChapter(testDb, novelId, { unread: true, position: 2 });

      const result = getFirstUnreadChapter(novelId);
      expect(result).toBeDefined();
      expect(result?.id).toBe(chapterId);
    });

    it('should filter out excluded scanlators', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 0,
        scanlator: 'Scan A',
      });
      const chapterId = await insertTestChapter(testDb, novelId, {
        unread: true,
        position: 1,
        scanlator: 'Scan B',
      });

      const result = getFirstUnreadChapter(novelId, undefined, undefined, [
        'Scan A',
      ]);
      expect(result).toBeDefined();
      expect(result?.id).toBe(chapterId);
    });
  });

  describe('getChapterCount and getChapterCountSync with excluded scanlators', () => {
    it('should exclude chapters with scanlators in excludedScanlators list', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        scanlator: 'Scan A',
        position: 0,
      });
      await insertTestChapter(testDb, novelId, {
        scanlator: 'Scan B',
        position: 1,
      });
      await insertTestChapter(testDb, novelId, {
        scanlator: null,
        position: 2,
      });
      await insertTestChapter(testDb, novelId, { scanlator: '', position: 3 });

      // Count without exclusions should be 4
      const countAll = await getChapterCount(novelId);
      expect(countAll).toBe(4);
      const countAllSync = getChapterCountSync(novelId);
      expect(countAllSync).toBe(4);

      // Exclude 'Scan A' -> count should be 3 (Scan B, null, '')
      const countExcludeA = await getChapterCount(novelId, '1', undefined, [
        'Scan A',
      ]);
      expect(countExcludeA).toBe(3);
      const countExcludeASync = getChapterCountSync(novelId, '1', undefined, [
        'Scan A',
      ]);
      expect(countExcludeASync).toBe(3);

      // Exclude 'Scan A' and 'Scan B' -> count should be 2 (null, '')
      const countExcludeBoth = await getChapterCount(novelId, '1', undefined, [
        'Scan A',
        'Scan B',
      ]);
      expect(countExcludeBoth).toBe(2);
      const countExcludeBothSync = getChapterCountSync(
        novelId,
        '1',
        undefined,
        ['Scan A', 'Scan B'],
      );
      expect(countExcludeBothSync).toBe(2);
    });
  });

  describe('getNovelScanlators', () => {
    it('should return unique scanlators', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, { scanlator: 'Scan A' });
      await insertTestChapter(testDb, novelId, { scanlator: 'Scan B' });
      await insertTestChapter(testDb, novelId, { scanlator: 'Scan A' }); // Duplicate
      await insertTestChapter(testDb, novelId, { scanlator: '' }); // Empty
      await insertTestChapter(testDb, novelId, { scanlator: null }); // Null

      const scanlators = await getNovelScanlators(novelId);
      expect(scanlators).toHaveLength(2);
      expect(scanlators).toContain('Scan A');
      expect(scanlators).toContain('Scan B');

      const scanlatorsSync = getNovelScanlatorsSync(novelId);
      expect(scanlatorsSync).toHaveLength(2);
      expect(scanlatorsSync).toContain('Scan A');
      expect(scanlatorsSync).toContain('Scan B');
    });
  });
  describe('increaseTimeSpent', () => {
    it('should increase timeSpent from default 0', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {});

      await increaseTimeSpent(chapterId, 500);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.timeSpent).toBe(500);
    });

    it('should accumulate timeSpent across multiple calls', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {});

      await increaseTimeSpent(chapterId, 300);
      await increaseTimeSpent(chapterId, 200);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.timeSpent).toBe(500);
    });

    it('should add to a pre-existing non-zero timeSpent', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        timeSpent: 1000,
      });

      await increaseTimeSpent(chapterId, 250);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.timeSpent).toBe(1250);
    });

    it('should only update the targeted chapter', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId, {});
      const chapterId2 = await insertTestChapter(testDb, novelId, {});

      await increaseTimeSpent(chapterId1, 400);

      const chapters = await getNovelChapters(novelId);
      const chapter1 = chapters.find(c => c.id === chapterId1);
      const chapter2 = chapters.find(c => c.id === chapterId2);
      expect(chapter1?.timeSpent).toBe(400);
      expect(chapter2?.timeSpent).toBe(0);
    });

    it('should be a no-op for a non-existent chapterId', async () => {
      await expect(increaseTimeSpent(999999, 100)).resolves.not.toThrow();
    });

    it('should handle a timeSpent value of 0', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        timeSpent: 750,
      });

      await increaseTimeSpent(chapterId, 0);

      const chapters = await getNovelChapters(novelId);
      const chapter = chapters.find(c => c.id === chapterId);
      expect(chapter?.timeSpent).toBe(750);
    });
  });

  describe('getChapterByPath & getChapterByPathSync', () => {
    it('matches chapter by (novelId, path) across novels and normalizes sync booleans', async () => {
      const testDb = getTestDb();
      const novelA = await insertTestNovel(testDb, {
        path: '/novel-a',
        pluginId: 'plugin-a',
      });
      const novelB = await insertTestNovel(testDb, {
        path: '/novel-b',
        pluginId: 'plugin-a',
      });

      const chAId = await insertTestChapter(testDb, novelA, {
        path: 'shared/ch-1',
        name: 'Novel A Ch 1',
        unread: false,
        bookmark: true,
        isDownloaded: true,
      });
      const chBId = await insertTestChapter(testDb, novelB, {
        path: 'shared/ch-1',
        name: 'Novel B Ch 1',
        unread: true,
        bookmark: false,
        isDownloaded: false,
      });

      const asyncA = await getChapterByPath(novelA, 'shared/ch-1');
      const asyncB = await getChapterByPath(novelB, 'shared/ch-1');
      expect(asyncA?.id).toBe(chAId);
      expect(asyncA?.novelId).toBe(novelA);
      expect(asyncB?.id).toBe(chBId);
      expect(asyncB?.novelId).toBe(novelB);
      expect(await getChapterByPath(novelA, 'missing')).toBeUndefined();

      const syncA = getChapterByPathSync(novelA, 'shared/ch-1');
      expect(syncA).toMatchObject({
        id: chAId,
        novelId: novelA,
        unread: false,
        bookmark: true,
        isDownloaded: true,
      });
      expect(typeof syncA?.unread).toBe('boolean');
      expect(typeof syncA?.bookmark).toBe('boolean');
      expect(typeof syncA?.isDownloaded).toBe('boolean');
      expect(getChapterByPathSync(novelA, 'missing')).toBeUndefined();
    });
  });

  describe('getLastReadChapter & getLastReadChapterSync', () => {
    it('returns the chapter with the most recent readTime (id DESC tiebreaker) and normalizes sync booleans', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const otherNovelId = await insertTestNovel(testDb, {
        path: '/other-novel',
        pluginId: 'other-plugin',
      });

      await insertTestChapter(testDb, novelId, {
        path: '/ch-1',
        readTime: '2026-12-01 10:00:00',
        unread: false,
      });
      await insertTestChapter(testDb, novelId, {
        path: '/ch-2',
        readTime: '2026-12-09 21:36:08',
        unread: true,
      });
      const ch3Id = await insertTestChapter(testDb, novelId, {
        path: '/ch-3',
        readTime: '2026-12-09 21:36:08',
        unread: true,
        bookmark: true,
        isDownloaded: false,
      });
      await insertTestChapter(testDb, otherNovelId, {
        path: '/other-ch',
        readTime: '2026-12-10 00:00:00',
      });

      const asyncRes = await getLastReadChapter(novelId);
      expect(asyncRes?.id).toBe(ch3Id);
      expect(asyncRes?.novelId).toBe(novelId);

      const syncRes = getLastReadChapterSync(novelId);
      expect(syncRes).toMatchObject({
        id: ch3Id,
        novelId,
        unread: true,
        bookmark: true,
        isDownloaded: false,
      });
      expect(typeof syncRes?.unread).toBe('boolean');
      expect(typeof syncRes?.bookmark).toBe('boolean');
      expect(typeof syncRes?.isDownloaded).toBe('boolean');
    });

    it('returns undefined when no chapters have a readTime', async () => {
      const testDb = getTestDb();
      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      await insertTestChapter(testDb, novelId, {
        path: '/ch-1',
        readTime: null,
        unread: false,
      });

      expect(await getLastReadChapter(novelId)).toBeUndefined();
      expect(getLastReadChapterSync(novelId)).toBeUndefined();
    });
  });
});
