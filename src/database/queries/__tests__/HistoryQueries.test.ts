/**
 * Tests for HistoryQueries
 *
 * These tests use a real in-memory database to verify actual data returned by queries.
 */

import './mockDb';
import { setupTestDatabase, getTestDb, teardownTestDatabase } from './setup';
import { insertTestNovel, insertTestChapter, clearAllTables } from './testData';

import {
  getHistoryFromDb,
  insertHistory,
  deleteChapterHistory,
  deleteNovelHistory,
  deleteAllHistory,
} from '../HistoryQueries';

const getLastReadAt = (novelId: number) =>
  (
    getTestDb().sqlite.executeSync(
      'SELECT lastReadAt FROM Novel WHERE id = ?',
      [novelId],
    ).rows[0] as { lastReadAt: string | null }
  ).lastReadAt;

const hasUpdateTrigger = () =>
  getTestDb().sqlite.executeSync(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'update_novel_stats_on_update'",
  ).rows.length === 1;

describe('HistoryQueries', () => {
  beforeEach(() => {
    const testDb = setupTestDatabase();
    clearAllTables(testDb);
  });

  afterAll(() => {
    teardownTestDatabase();
  });

  describe('getHistoryFromDb', () => {
    it('should return reading history grouped by novel', async () => {
      const testDb = getTestDb();

      const novelId1 = await insertTestNovel(testDb, { inLibrary: true });
      const novelId2 = await insertTestNovel(testDb, { inLibrary: true });

      const chapterId1 = await insertTestChapter(testDb, novelId1);
      const chapterId2 = await insertTestChapter(testDb, novelId2);

      await insertHistory(chapterId1);
      await insertHistory(chapterId2);

      const result = await getHistoryFromDb();

      expect(result.length).toBeGreaterThanOrEqual(2);
      const novelIds = result.map(h => h.novelId);
      expect(novelIds).toContain(novelId1);
      expect(novelIds).toContain(novelId2);
      expect(result.every(item => item.inLibrary)).toBe(true);
    });

    it('limits the FAB lookup to the latest chapter across novels', async () => {
      const testDb = getTestDb();
      const olderNovel = await insertTestNovel(testDb);
      const recentNovel = await insertTestNovel(testDb);
      await insertTestChapter(testDb, olderNovel, {
        readTime: '2026-12-10 12:00:00',
      });
      const latest = await insertTestChapter(testDb, recentNovel, {
        readTime: '2026-12-11 12:00:00',
      });

      expect((await getHistoryFromDb(1)).map(chapter => chapter.id)).toEqual([
        latest,
      ]);
    });

    it('should return empty array when no history exists', async () => {
      const result = await getHistoryFromDb();

      expect(result).toEqual([]);
    });

    it('should only return chapters with readTime', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId);
      await insertTestChapter(testDb, novelId); // No readTime

      await insertHistory(chapterId1);

      const result = await getHistoryFromDb();

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(chapterId1);
    });
  });

  describe('insertHistory', () => {
    it('should set readTime to current time', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId, {
        readTime: null,
      });

      await insertHistory(chapterId);

      const history = await getHistoryFromDb();
      const chapter = history.find(h => h.id === chapterId);
      expect(chapter?.readTime).toBeDefined();
      expect(chapter?.readTime).not.toBeNull();
    });
  });

  describe('deleteChapterHistory', () => {
    it('should remove chapter from history', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId = await insertTestChapter(testDb, novelId);

      await insertHistory(chapterId);
      await deleteChapterHistory(chapterId);

      const history = await getHistoryFromDb();
      expect(history.find(h => h.id === chapterId)).toBeUndefined();
    });
  });

  describe('deleteNovelHistory', () => {
    it('should clear only the selected novel history', async () => {
      const testDb = getTestDb();

      const novelId1 = await insertTestNovel(testDb, { inLibrary: true });
      const novelId2 = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId1);
      const chapterId2 = await insertTestChapter(testDb, novelId1);
      const chapterId3 = await insertTestChapter(testDb, novelId2);

      await insertHistory(chapterId1);
      await insertHistory(chapterId2);
      await insertHistory(chapterId3);
      await deleteNovelHistory(novelId1);

      const history = await getHistoryFromDb();
      expect(history.map(item => item.novelId)).not.toContain(novelId1);
      expect(history.map(item => item.novelId)).toContain(novelId2);
    });

    it("should reset only the selected novel's lastReadAt", async () => {
      const testDb = getTestDb();

      const novelId1 = await insertTestNovel(testDb, { inLibrary: true });
      const novelId2 = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId1);
      const chapterId2 = await insertTestChapter(testDb, novelId2);

      await insertHistory(chapterId1);
      await insertHistory(chapterId2);
      await deleteNovelHistory(novelId1);

      expect(getLastReadAt(novelId1)).toBeNull();
      expect(getLastReadAt(novelId2)).not.toBeNull();
      expect(hasUpdateTrigger()).toBe(true);
    });
  });

  describe('deleteAllHistory', () => {
    it('should clear all reading history', async () => {
      const testDb = getTestDb();

      const novelId1 = await insertTestNovel(testDb, { inLibrary: true });
      const novelId2 = await insertTestNovel(testDb, { inLibrary: true });

      const chapterId1 = await insertTestChapter(testDb, novelId1);
      const chapterId2 = await insertTestChapter(testDb, novelId2);

      await insertHistory(chapterId1);
      await insertHistory(chapterId2);
      await deleteAllHistory();

      const history = await getHistoryFromDb();
      expect(history).toEqual([]);
    });

    it('should reset lastReadAt and keep novel stats tracking reads', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId);
      const chapterId2 = await insertTestChapter(testDb, novelId);

      await insertHistory(chapterId1);
      await deleteAllHistory();

      expect(getLastReadAt(novelId)).toBeNull();
      expect(hasUpdateTrigger()).toBe(true);

      await insertHistory(chapterId2);
      expect(getLastReadAt(novelId)).not.toBeNull();
    });

    it('should roll back and keep the update trigger when clearing fails', async () => {
      const testDb = getTestDb();

      const novelId = await insertTestNovel(testDb, { inLibrary: true });
      const chapterId1 = await insertTestChapter(testDb, novelId);
      const chapterId2 = await insertTestChapter(testDb, novelId);
      await insertHistory(chapterId1);

      // Fails only the stats fix-up that runs while the trigger is suspended.
      testDb.sqlite.executeSync(
        `CREATE TRIGGER fail_novel_update BEFORE UPDATE ON Novel
         WHEN NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'update_novel_stats_on_update')
         BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
      );
      try {
        await expect(deleteAllHistory()).rejects.toThrow();
        await expect(deleteNovelHistory(novelId)).rejects.toThrow();
      } finally {
        testDb.sqlite.executeSync('DROP TRIGGER fail_novel_update');
      }

      expect((await getHistoryFromDb()).map(item => item.id)).toEqual([
        chapterId1,
      ]);
      expect(hasUpdateTrigger()).toBe(true);

      testDb.sqlite.executeSync('UPDATE Novel SET lastReadAt = NULL');
      await insertHistory(chapterId2);
      expect(getLastReadAt(novelId)).not.toBeNull();
    });
  });
});
