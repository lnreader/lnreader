import {
  eq,
  getColumns,
  sql,
  inArray,
  and,
  lte,
  isNotNull,
  desc,
  asc,
  count,
  min,
  like,
  or,
  gt,
  lt,
  isNull,
  notInArray,
} from 'drizzle-orm';
import { showToast } from '@utils/showToast';
import { ChapterInfo, DownloadedChapter, Update } from '../types';
import { ChapterItem } from '@plugins/types';

import { getString } from '@i18n/translations';
import { NOVEL_STORAGE } from '@utils/Storages';
import { dbManager } from '@database/db';
import { chapterSchema, novelSchema } from '@database/schema';
import NativeFile from '@modules/native-file';
import type { Transaction } from '@op-engineering/op-sqlite';
import { ChapterFilterKey, ChapterOrderKey } from '@database/constants';
import { chapterFilterToSQL, chapterOrderToSQL } from '@database/utils/parser';
import { castInt } from '@database/manager/manager';
import { createNovelTriggerQueryUpdate } from '@database/queryStrings/triggers';
import { notifyChapterStateChanged } from '@services/sync/syncDirtyNotifier';

const CHAPTER_ID_BATCH_SIZE = 500;
const chunkChapterIds = (chapterIds: number[]) =>
  Array.from(
    { length: Math.ceil(chapterIds.length / CHAPTER_ID_BATCH_SIZE) },
    (_, index) =>
      chapterIds.slice(
        index * CHAPTER_ID_BATCH_SIZE,
        (index + 1) * CHAPTER_ID_BATCH_SIZE,
      ),
  );

// #region Mutations

/**
 * Insert or update chapters using Drizzle ORM
 */
export const insertChapters = async (
  novelId: number,
  chapters?: ChapterItem[],
  options?: {
    page?: string;
    touchUpdatedTime?: boolean;
    preferNullReleaseTime?: boolean;
  },
): Promise<void> => {
  if (!chapters?.length) {
    return;
  }

  const nowSql = sql`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

  const rows = chapters.map((c, index) => {
    let scanlatorStr: string | null = null;
    if (c.scanlator) {
      scanlatorStr = Array.isArray(c.scanlator)
        ? c.scanlator.filter(Boolean).join(', ')
        : c.scanlator;
    }

    return {
      path: c.path,
      name: c.name || `Chapter ${index + 1}`,
      releaseTime:
        c.releaseTime ?? (options?.preferNullReleaseTime ? null : ''),
      novelId,
      chapterNumber: c.chapterNumber ?? index + 1,
      page: options?.page ?? c.page ?? '1',
      position: index,
      scanlator: scanlatorStr,
    };
  });

  // Existing chapters only reach the Updates tab when renamed (e.g. a plugin
  // drops its "🔒" locked marker once the chapter becomes free). Metadata
  // changes (release time, position, page, number) never touch updatedTime.
  let renamedPaths: string[] = [];
  if (options?.touchUpdatedTime) {
    const storedNames = new Map(
      (
        await dbManager
          .select({ path: chapterSchema.path, name: chapterSchema.name })
          .from(chapterSchema)
          .where(eq(chapterSchema.novelId, novelId))
          .all()
      ).map(c => [c.path, c.name]),
    );
    renamedPaths = rows
      .filter(
        r => storedNames.has(r.path) && storedNames.get(r.path) !== r.name,
      )
      .map(r => r.path);
  }

  // Mark renames before the upsert: if the process dies in between, the next
  // update still sees the old name and marks it again.
  if (renamedPaths.length) {
    await dbManager.write(async tx => {
      for (let i = 0; i < renamedPaths.length; i += CHAPTER_ID_BATCH_SIZE) {
        await tx
          .update(chapterSchema)
          .set({ updatedTime: nowSql })
          .where(
            and(
              eq(chapterSchema.novelId, novelId),
              inArray(
                chapterSchema.path,
                renamedPaths.slice(i, i + CHAPTER_ID_BATCH_SIZE),
              ),
            ),
          )
          .run();
      }
    });
  }

  // An empty incoming releaseTime keeps the stored one (best-effort dates).
  const releaseTimeSql = sql`COALESCE(NULLIF(excluded.releaseTime, ''), ${chapterSchema.releaseTime})`;

  await dbManager.batch(rows, (tx, ph) =>
    tx
      .insert(chapterSchema)
      .values({
        path: ph('path'),
        name: ph('name'),
        releaseTime: ph('releaseTime'),
        novelId: ph('novelId'),
        chapterNumber: ph('chapterNumber'),
        page: ph('page'),
        position: ph('position'),
        scanlator: ph('scanlator'),
        ...(options?.touchUpdatedTime ? { updatedTime: nowSql } : {}),
      })
      .onConflictDoUpdate({
        target: [chapterSchema.novelId, chapterSchema.path],
        // updatedTime must stay out of this SET: naming it fires the per-row
        // update_novel_stats_on_update trigger even when the value is unchanged.
        set: {
          page: sql`excluded.page`,
          position: sql`excluded.position`,
          name: sql`excluded.name`,
          releaseTime: releaseTimeSql,
          chapterNumber: sql`excluded.chapterNumber`,
          scanlator: sql`excluded.scanlator`,
        },
        where: sql`NOT (
          ${chapterSchema.page} IS excluded.page
          AND ${chapterSchema.position} IS excluded.position
          AND ${chapterSchema.name} IS excluded.name
          AND ${chapterSchema.releaseTime} IS ${releaseTimeSql}
          AND ${chapterSchema.chapterNumber} IS excluded.chapterNumber
          AND ${chapterSchema.scanlator} IS excluded.scanlator
        )`,
      })
      .prepare(),
  );
};

export const markChapterRead = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: false, syncUpdatedAt: new Date().toISOString() })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
  notifyChapterStateChanged();
};

export const markChaptersRead = async (chapterIds: number[]): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ unread: false, syncUpdatedAt })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
  notifyChapterStateChanged();
};

export const markChapterUnread = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: true, syncUpdatedAt: new Date().toISOString() })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
  notifyChapterStateChanged();
};

export const markChaptersUnread = async (
  chapterIds: number[],
): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ unread: true, syncUpdatedAt })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
  notifyChapterStateChanged();
};

/**
 * Runs bulk chapter updates with the per-row update trigger suspended.
 *
 * The trigger recounts a novel's chapters once per changed row, which is
 * quadratic for large novels; callers must fix the affected aggregates
 * themselves. Uses `writeRaw` because Drizzle's op-sqlite transaction can
 * commit the DROP before an async body finishes.
 */
export const withoutChapterUpdateTrigger = async (
  fn: (tx: Transaction) => Promise<void>,
): Promise<void> => {
  try {
    await dbManager.writeRaw(async tx => {
      await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats_on_update');
      await fn(tx);
      await tx.execute(createNovelTriggerQueryUpdate);
    });
  } catch (error) {
    // A rollback normally restores the trigger. If the transaction was ended
    // from outside the write queue, the DROP may already be committed.
    await dbManager
      .writeRaw(async tx => {
        await tx.execute(createNovelTriggerQueryUpdate);
      })
      .catch(() => {});
    throw error;
  }
};

const toIdList = (novelIds: number | number[]) =>
  Array.isArray(novelIds) ? novelIds : [novelIds];
const placeholders = (ids: number[]) => ids.map(() => '?').join(', ');

export const markAllChaptersRead = async (
  novelIds: number | number[],
): Promise<void> => {
  const ids = toIdList(novelIds);
  if (!ids.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await withoutChapterUpdateTrigger(async tx => {
    await tx.execute(
      `UPDATE Chapter SET unread = 0, syncUpdatedAt = ? WHERE novelId IN (${placeholders(
        ids,
      )})`,
      [syncUpdatedAt, ...ids],
    );
    await tx.execute(
      `UPDATE Novel SET chaptersUnread = 0 WHERE id IN (${placeholders(ids)})`,
      ids,
    );
  });
  notifyChapterStateChanged();
};

export const markAllChaptersUnread = async (
  novelIds: number | number[],
): Promise<void> => {
  const ids = toIdList(novelIds);
  if (!ids.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await withoutChapterUpdateTrigger(async tx => {
    await tx.execute(
      `UPDATE Chapter SET unread = 1, progress = 0, syncUpdatedAt = ? WHERE novelId IN (${placeholders(
        ids,
      )})`,
      [syncUpdatedAt, ...ids],
    );
    await tx.execute(
      `UPDATE Novel
       SET chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id)
       WHERE id IN (${placeholders(ids)})`,
      ids,
    );
  });
  notifyChapterStateChanged();
};

// Imported (local) novels have no source to re-download from, so their
// chapter files are the only copy and must never be deleted one by one.
const notLocalNovel = sql`${novelSchema.isLocal} IS NOT 1`;

const getLocalNovelIds = async (novelIds: number[]) => {
  if (!novelIds.length) {
    return new Set<number>();
  }
  const rows = await dbManager
    .select({ id: novelSchema.id })
    .from(novelSchema)
    .where(
      and(
        inArray(
          novelSchema.id,
          sql`(SELECT value FROM json_each(${JSON.stringify([...new Set(novelIds)])}))`,
        ),
        eq(novelSchema.isLocal, true),
      ),
    )
    .all();
  return new Set(rows.map(row => row.id));
};

const deleteDownloadedFiles = async (
  pluginId: string,
  novelId: number,
  chapterId: number,
) => {
  try {
    const chapterFolder = `${NOVEL_STORAGE}/${pluginId}/${novelId}/${chapterId}`;
    await NativeFile.unlink(chapterFolder);
  } catch {
    throw new Error(getString('novelScreen.deleteChapterError'));
  }
};

// delete downloaded chapter
export const deleteChapter = async (
  pluginId: string,
  novelId: number,
  chapterId: number,
): Promise<void> => {
  if ((await getLocalNovelIds([novelId])).size) {
    return;
  }
  await deleteDownloadedFiles(pluginId, novelId, chapterId);
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ isDownloaded: false })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

export const deleteChapters = async (
  pluginId: string,
  novelId: number,
  chapterIds?: number[],
): Promise<void> => {
  if (!chapterIds?.length || (await getLocalNovelIds([novelId])).size) {
    return;
  }

  for (const ids of chunkChapterIds(chapterIds)) {
    await Promise.all(
      ids.map(chapterId => deleteDownloadedFiles(pluginId, novelId, chapterId)),
    );
  }

  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ isDownloaded: false })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

/** Increases the timeSpent for the specified chapterId by the given amount */
export const increaseTimeSpent = async (
  chapterId: number,
  timeSpent: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({
        timeSpent: sql`COALESCE(${chapterSchema.timeSpent}, 0) + ${timeSpent}`,
      })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

/*
  Deletes all downloaded chapters from the database
*/
export const deleteDownloads = async (
  chapters?: Pick<DownloadedChapter, 'id' | 'novelId' | 'pluginId'>[],
): Promise<void> => {
  chapters ??= await dbManager
    .select({
      id: chapterSchema.id,
      novelId: chapterSchema.novelId,
      pluginId: novelSchema.pluginId,
    })
    .from(chapterSchema)
    .innerJoin(novelSchema, eq(novelSchema.id, chapterSchema.novelId))
    .where(and(downloadedChapterFilter, notLocalNovel))
    .all();

  const localNovelIds = await getLocalNovelIds(
    chapters.map(chapter => chapter.novelId),
  );
  chapters = chapters.filter(chapter => !localNovelIds.has(chapter.novelId));
  if (!chapters.length) {
    return;
  }
  await Promise.all(
    chapters.map(chapter =>
      deleteDownloadedFiles(chapter.pluginId, chapter.novelId, chapter.id),
    ),
  );
  const chapterIds = chapters.map(chapter => chapter.id);
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ isDownloaded: false })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

export const deleteReadChaptersFromDb = async (): Promise<void> => {
  const chapters = await getReadDownloadedChapters();
  await Promise.all(
    chapters.map(chapter =>
      deleteDownloadedFiles(chapter.pluginId, chapter.novelId, chapter.id),
    ),
  );
  const chapterIds = chapters?.map(chapter => chapter.id);
  if (chapterIds?.length) {
    await dbManager.write(async tx => {
      await tx
        .update(chapterSchema)
        .set({ isDownloaded: false })
        .where(inArray(chapterSchema.id, chapterIds))
        .run();
    });
  }
  showToast(getString('novelScreen.readChaptersDeleted'));
};

export const updateChapterProgress = async (
  chapterId: number,
  progress: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ progress, syncUpdatedAt: new Date().toISOString() })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
  notifyChapterStateChanged();
};

export const updateChapterProgressByIds = async (
  chapterIds: number[],
  progress: number,
): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ progress, syncUpdatedAt })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
  notifyChapterStateChanged();
};

export const bookmarkChapter = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({
        bookmark: sql`NOT ${chapterSchema.bookmark}`,
        syncUpdatedAt: new Date().toISOString(),
      })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
  notifyChapterStateChanged();
};

export const bookmarkChapters = async (chapterIds: number[]): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  const syncUpdatedAt = new Date().toISOString();
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({
          bookmark: sql`NOT ${chapterSchema.bookmark}`,
          syncUpdatedAt,
        })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
  notifyChapterStateChanged();
};

export const markPreviuschaptersRead = async (
  chapterId: number,
  novelId: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: false, syncUpdatedAt: new Date().toISOString() })
      .where(
        and(
          lte(chapterSchema.id, chapterId),
          eq(chapterSchema.novelId, novelId),
        ),
      )
      .run();
  });
  notifyChapterStateChanged();
};

export const markPreviousChaptersUnread = async (
  chapterId: number,
  novelId: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({
        unread: true,
        progress: 0,
        syncUpdatedAt: new Date().toISOString(),
      })
      .where(
        and(
          lte(chapterSchema.id, chapterId),
          eq(chapterSchema.novelId, novelId),
        ),
      )
      .run();
  });
  notifyChapterStateChanged();
};

export const clearUpdates = async (): Promise<void> => {
  await dbManager.write(async tx => {
    // The chapter update trigger recalculates novel aggregates once per row.
    // Bypass it for this database-wide operation and update the one affected
    // aggregate in bulk instead.
    await tx.run(
      sql.raw('DROP TRIGGER IF EXISTS update_novel_stats_on_update'),
    );
    await tx.update(chapterSchema).set({ updatedTime: null }).run();
    await tx.update(novelSchema).set({ lastUpdatedAt: null }).run();
    await tx.run(sql.raw(createNovelTriggerQueryUpdate));
  });
};

// #endregion
// #region Selectors

export const getCustomPages = (novelId: number) => {
  return dbManager.allSync(
    dbManager
      .selectDistinct({ page: chapterSchema.page })
      .from(chapterSchema)
      .where(eq(chapterSchema.novelId, novelId))
      .orderBy(asc(castInt(chapterSchema.page))),
  );
};

const scanlatorFilterToSQL = (excludedScanlators?: string[]) => {
  if (!excludedScanlators || excludedScanlators.length === 0) {
    return undefined;
  }
  return or(
    isNull(chapterSchema.scanlator),
    eq(chapterSchema.scanlator, ''),
    notInArray(chapterSchema.scanlator, excludedScanlators),
  );
};

export const getNovelChapters = async (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  limit: number = 1000,
  excludedScanlators?: string[],
): Promise<ChapterInfo[]> => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    !page ? undefined : eq(chapterSchema.page, page),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  return dbManager
    .select()
    .from(chapterSchema)
    .where(and(...conditions))
    .orderBy(chapterOrderToSQL(sort))
    .limit(limit)
    .all();
};

/**
 * Returns every chapter row for a novel.
 *
 * This is intentionally separate from getNovelChapters, whose default limit is
 * used to keep interactive screens responsive. Backup creation and migration
 * must never use a paginated UI query because doing so silently drops chapters.
 */
export const getAllNovelChapters = async (
  novelId: number,
): Promise<ChapterInfo[]> =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(eq(chapterSchema.novelId, novelId))
    .orderBy(asc(chapterSchema.id))
    .all();

export const getNovelChaptersSync = (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  limit: number = 1000,
  excludedScanlators?: string[],
): ChapterInfo[] => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    !page ? undefined : eq(chapterSchema.page, page),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  return dbManager.allSync(
    dbManager
      .select()
      .from(chapterSchema)
      .where(and(...conditions))
      .orderBy(chapterOrderToSQL(sort))
      .limit(limit), // Adding a limit to prevent potential performance issues with large datasets
  );
};
/**
 * @deprecated, use getNovelChapters with whereConditions instead
 */
export const getUnreadNovelChapters = async (
  novelId: number,
): Promise<ChapterInfo[]> =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(eq(chapterSchema.novelId, novelId), eq(chapterSchema.unread, true)),
    );
/**
 * @deprecated, use getNovelChapters with whereConditions instead
 */
export const getAllUndownloadedChapters = async (
  novelId: number,
): Promise<ChapterInfo[]> =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.isDownloaded, false),
      ),
    )
    .orderBy(asc(castInt(chapterSchema.page)), asc(chapterSchema.position));
/**
 * @deprecated, use getNovelChapters with whereConditions instead
 */
export const getAllUndownloadedAndUnreadChapters = async (
  novelId: number,
): Promise<ChapterInfo[]> =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.isDownloaded, false),
        eq(chapterSchema.unread, true),
      ),
    )
    .orderBy(asc(castInt(chapterSchema.page)), asc(chapterSchema.position))
    .all();

const normalizeSyncChapterBooleans = (
  row: ChapterInfo | undefined,
): ChapterInfo | undefined =>
  row
    ? {
        ...row,
        bookmark: Boolean(row.bookmark),
        unread: Boolean(row.unread),
        isDownloaded: Boolean(row.isDownloaded),
      }
    : undefined;

export const getChapter = async (chapterId: number) =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(eq(chapterSchema.id, chapterId))
    .get();

const chapterByPathQuery = (novelId: number, chapterPath: string) =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.path, chapterPath),
      ),
    );

const lastReadChapterQuery = (novelId: number) =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        isNotNull(chapterSchema.readTime),
      ),
    )
    .orderBy(
      desc(sql`julianday(${chapterSchema.readTime})`),
      desc(chapterSchema.readTime),
      desc(chapterSchema.id),
    )
    .limit(1);

export const getChapterByPath = async (
  novelId: number,
  chapterPath: string,
): Promise<ChapterInfo | undefined> =>
  chapterByPathQuery(novelId, chapterPath).get();

export const getChapterByPathSync = (
  novelId: number,
  chapterPath: string,
): ChapterInfo | undefined =>
  normalizeSyncChapterBooleans(
    dbManager.getSync(chapterByPathQuery(novelId, chapterPath)),
  );

export const getLastReadChapter = async (
  novelId: number,
): Promise<ChapterInfo | undefined> => lastReadChapterQuery(novelId).get();

export const getLastReadChapterSync = (
  novelId: number,
): ChapterInfo | undefined =>
  normalizeSyncChapterBooleans(
    dbManager.getSync(lastReadChapterQuery(novelId)),
  );

export const getPageChapters = async (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  offset?: number,
  limit?: number,
  excludedScanlators?: string[],
): Promise<ChapterInfo[]> => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page || '1'),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  const query = dbManager
    .select()
    .from(chapterSchema)
    .where(and(...conditions))
    .$dynamic();

  if (sort) {
    query.orderBy(chapterOrderToSQL(sort));
  }
  if (limit !== undefined) {
    query.limit(limit);
  }
  if (offset !== undefined) {
    query.offset(offset);
  }

  return query.all();
};

export const getPageChapterIds = async (
  novelId: number,
  filter?: ChapterFilterKey[],
  page?: string,
  excludedScanlators?: string[],
): Promise<number[]> => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page || '1'),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  const rows = await dbManager
    .select({ id: chapterSchema.id })
    .from(chapterSchema)
    .where(and(...conditions))
    .all();

  return rows.map(chapter => chapter.id);
};

export const getChaptersByIds = async (
  chapterIds: number[],
): Promise<ChapterInfo[]> => {
  const chapters = await Promise.all(
    chunkChapterIds(chapterIds).map(ids =>
      dbManager
        .select()
        .from(chapterSchema)
        .where(inArray(chapterSchema.id, ids))
        .all(),
    ),
  );
  const chaptersById = new Map(
    chapters.flat().map(chapter => [chapter.id, chapter]),
  );

  return chapterIds.flatMap(chapterId => {
    const chapter = chaptersById.get(chapterId);
    return chapter ? [chapter] : [];
  });
};

export const getChapterCount = async (
  novelId: number,
  page: string = '1',
  filter?: ChapterFilterKey[],
  excludedScanlators?: string[],
) => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  return await dbManager.$count(chapterSchema, and(...conditions));
};

export const getChapterCountSync = (
  novelId: number,
  page: string = '1',
  filter?: ChapterFilterKey[],
  excludedScanlators?: string[],
): number => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  // Using count(*) as name because the current drizzle version generates wrong type
  const result = dbManager.getSync(
    dbManager
      .select({ 'count(*)': count() })
      .from(chapterSchema)
      .where(and(...conditions)),
  );

  return result?.['count(*)'] ?? 0;
};

export const getPageChaptersBatched = async (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  batch: number = 0,
  excludedScanlators?: string[],
) => {
  const limit = 1000;
  const offset = 1000 * batch;
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page || '1'),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  const query = dbManager
    .select()
    .from(chapterSchema)
    .where(and(...conditions))
    .limit(limit)
    .offset(offset)
    .$dynamic();

  if (sort) {
    query.orderBy(chapterOrderToSQL(sort));
  }
  return query.all();
};

export const getNovelChaptersByNumber = async (
  novelId: number,
  chapterNumber: number,
) => {
  return dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.position, chapterNumber - 1),
      ),
    )
    .all();
};

export const getFirstUnreadChapter = (
  novelId: number,
  filter?: ChapterFilterKey[],
  page?: string,
  excludedScanlators?: string[],
) => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    eq(chapterSchema.page, page || '1'),
    eq(chapterSchema.unread, true),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];
  return dbManager.getSync(
    dbManager
      .select()
      .from(chapterSchema)
      .where(and(...conditions))
      .orderBy(asc(chapterSchema.position))
      .limit(1),
  );
};

export const getNovelChaptersByName = async (
  novelId: number,
  searchText: string,
) => {
  return dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        like(chapterSchema.name, `%${searchText}%`),
      ),
    )
    .all();
};

export const getPrevChapter = async (
  novelId: number,
  chapterPosition: number,
  page: string,
  excludedScanlators?: string[],
) => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    or(
      and(
        eq(chapterSchema.page, castInt(page)),
        lt(chapterSchema.position, castInt(chapterPosition)),
      ),
      lt(chapterSchema.page, castInt(page)),
    ),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  return dbManager
    .select()
    .from(chapterSchema)
    .where(and(...conditions))
    .orderBy(
      desc(castInt(chapterSchema.page)),
      desc(castInt(chapterSchema.position)),
      desc(chapterSchema.id),
    )
    .limit(1)
    .get();
};

export const getNextChapter = async (
  novelId: number,
  chapterPosition: number,
  page: string,
  excludedScanlators?: string[],
) => {
  const conditions = [
    eq(chapterSchema.novelId, novelId),
    or(
      and(
        eq(chapterSchema.page, castInt(page)),
        gt(chapterSchema.position, castInt(chapterPosition)),
      ),
      gt(chapterSchema.page, castInt(page)),
    ),
    scanlatorFilterToSQL(excludedScanlators),
  ].filter(Boolean) as any[];

  return dbManager
    .select()
    .from(chapterSchema)
    .where(and(...conditions))
    .orderBy(
      asc(castInt(chapterSchema.page)),
      asc(castInt(chapterSchema.position)),
      asc(chapterSchema.id),
    )
    .limit(1)
    .get();
};

const getReadDownloadedChapters = async () =>
  dbManager
    .select({
      id: chapterSchema.id,
      novelId: chapterSchema.novelId,
      pluginId: novelSchema.pluginId,
    })
    .from(chapterSchema)
    .innerJoin(novelSchema, eq(novelSchema.id, chapterSchema.novelId))
    .where(
      and(
        eq(chapterSchema.unread, false),
        eq(chapterSchema.isDownloaded, true),
        notLocalNovel,
      ),
    )
    .all();

const downloadedChapterFilter = sql`${chapterSchema.isDownloaded} = 1`;

export const getDownloadsOverview = async () => {
  const downloads = dbManager.$with('downloads').as(
    dbManager
      .select({
        novelId: chapterSchema.novelId,
        chapterCount: count().as('chapter_count'),
        firstChapterId: min(chapterSchema.id).as('first_chapter_id'),
      })
      .from(chapterSchema)
      .innerJoin(novelSchema, eq(novelSchema.id, chapterSchema.novelId))
      .where(and(downloadedChapterFilter, notLocalNovel))
      .groupBy(chapterSchema.novelId),
  );

  return dbManager
    .with(downloads)
    .select({
      novel: {
        id: novelSchema.id,
        pluginId: novelSchema.pluginId,
        name: novelSchema.name,
        path: novelSchema.path,
        cover: novelSchema.cover,
      },
      count: downloads.chapterCount,
      chapter: getColumns(chapterSchema),
    })
    .from(downloads)
    .innerJoin(novelSchema, eq(novelSchema.id, downloads.novelId))
    .leftJoin(
      chapterSchema,
      and(
        eq(downloads.chapterCount, 1),
        eq(chapterSchema.id, downloads.firstChapterId),
      ),
    )
    .orderBy(asc(downloads.novelId))
    .all();
};

export const getDownloadedChapters = async (novelIds?: readonly number[]) =>
  dbManager
    .select({
      ...getColumns(chapterSchema),
      pluginId: novelSchema.pluginId,
      novelName: novelSchema.name,
      novelCover: novelSchema.cover,
      novelPath: novelSchema.path,
    })
    .from(chapterSchema)
    .innerJoin(novelSchema, eq(chapterSchema.novelId, novelSchema.id))
    .where(
      and(
        downloadedChapterFilter,
        notLocalNovel,
        novelIds
          ? inArray(
              chapterSchema.novelId,
              sql`(SELECT value FROM json_each(${JSON.stringify(novelIds)}))`,
            )
          : undefined,
      ),
    )
    .orderBy(asc(chapterSchema.id))
    .all();

/** Ids of a novel's downloaded chapters; cheap enough to run after every download. */
export const getDownloadedChapterIds = async (
  novelId: number,
): Promise<number[]> => {
  const rows = await dbManager
    .select({ id: chapterSchema.id })
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.isDownloaded, true),
      ),
    )
    .all();
  return rows.map(row => row.id);
};

export const getNovelDownloadedChapters = async (
  novelId: number,
  startPosition?: number,
  endPosition?: number,
): Promise<ChapterInfo[]> => {
  const query = dbManager
    .select()
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        eq(chapterSchema.isDownloaded, true),
      ),
    )
    .orderBy(asc(castInt(chapterSchema.page)), asc(chapterSchema.position))
    .$dynamic();

  if (startPosition !== undefined && endPosition !== undefined) {
    query.limit(endPosition - startPosition + 1).offset(startPosition - 1);
  }

  return query.all();
};

// updatedTime is written as UTC ISO ('...Z'), so the update day must be taken
// in local time; a bare DATE() yields the UTC day, which is "tomorrow" for
// users west of UTC late in the evening. Legacy rows without the 'Z' suffix
// were written in local time already.
const localUpdateDate = sql<string>`CASE
  WHEN ${chapterSchema.updatedTime} LIKE '%Z'
    THEN DATE(${chapterSchema.updatedTime}, 'localtime')
  ELSE DATE(${chapterSchema.updatedTime})
END`;

export const getUpdatedOverviewFromDb = async () =>
  dbManager
    .select({
      inLibrary: novelSchema.inLibrary,
      novelId: novelSchema.id,
      pluginId: novelSchema.pluginId,
      novelName: novelSchema.name,
      novelCover: novelSchema.cover,
      novelPath: novelSchema.path,
      updateDate: localUpdateDate.as('update_date'),
      updatesPerDay: count(),
    })
    .from(chapterSchema)
    .innerJoin(novelSchema, eq(chapterSchema.novelId, novelSchema.id))
    .where(isNotNull(chapterSchema.updatedTime))
    .groupBy(novelSchema.id, sql`update_date`)
    .orderBy(desc(sql`update_date`), novelSchema.id)
    .all();

export const getDetailedUpdatesQuery = (
  novelId: number,
  onlyDownloadableChapters?: boolean,
  updateDate?: string,
  limit?: number,
) =>
  dbManager
    .select({
      ...getColumns(chapterSchema),
      pluginId: novelSchema.pluginId,
      novelId: novelSchema.id,
      novelName: novelSchema.name,
      novelPath: novelSchema.path,
      novelCover: novelSchema.cover,
    })
    .from(chapterSchema)
    .innerJoin(novelSchema, eq(chapterSchema.novelId, novelSchema.id))
    .where(
      and(
        eq(novelSchema.id, novelId),
        onlyDownloadableChapters
          ? eq(chapterSchema.isDownloaded, true)
          : isNotNull(chapterSchema.updatedTime),
        updateDate ? eq(localUpdateDate, updateDate) : undefined,
      ),
    )
    .orderBy(desc(chapterSchema.updatedTime))
    .limit(limit ?? -1);

export const getGroupedUpdateChaptersQuery = (
  groups: readonly (readonly [novelId: number, updateDate: string])[],
) => {
  const updateDate = localUpdateDate;
  return (
    dbManager
      .select({
        ...getColumns(chapterSchema),
        pluginId: novelSchema.pluginId,
        novelName: novelSchema.name,
        novelPath: novelSchema.path,
        novelCover: novelSchema.cover,
        updateDate: updateDate.as('updateDate'),
      })
      // Keep the requested groups outermost so SQLite can seek chapters by novel.
      .from(sql`json_each(${JSON.stringify(groups)}) AS requested`)
      .crossJoin(chapterSchema)
      .innerJoin(novelSchema, eq(novelSchema.id, chapterSchema.novelId))
      .where(
        and(
          isNotNull(chapterSchema.updatedTime),
          sql`${chapterSchema.novelId} = json_extract(requested.value, '$[0]')
        AND ${updateDate} IS json_extract(requested.value, '$[1]')`,
        ),
      )
      .orderBy(desc(chapterSchema.updatedTime))
  );
};

export const getDetailedUpdatesFromDb = (
  novelId: number,
  onlyDownloadableChapters?: boolean,
  updateDate?: string,
  limit?: number,
): Promise<Update[]> =>
  getDetailedUpdatesQuery(
    novelId,
    onlyDownloadableChapters,
    updateDate,
    limit,
  ).all();

export const isChapterDownloaded = (chapterId: number): boolean => {
  const result = dbManager.getSync(
    dbManager
      .select({ id: chapterSchema.id })
      .from(chapterSchema)
      .where(
        and(
          eq(chapterSchema.id, chapterId),
          eq(chapterSchema.isDownloaded, true),
        ),
      ),
  );

  return !!result;
};

export const getNovelScanlators = async (
  novelId: number,
): Promise<string[]> => {
  const result = await dbManager
    .selectDistinct({ scanlator: chapterSchema.scanlator })
    .from(chapterSchema)
    .where(
      and(
        eq(chapterSchema.novelId, novelId),
        isNotNull(chapterSchema.scanlator),
        sql`${chapterSchema.scanlator} != ''`,
      ),
    )
    .all();
  return result.map(r => r.scanlator).filter(Boolean) as string[];
};

export const getNovelScanlatorsSync = (novelId: number): string[] => {
  const result = dbManager.allSync(
    dbManager
      .selectDistinct({ scanlator: chapterSchema.scanlator })
      .from(chapterSchema)
      .where(
        and(
          eq(chapterSchema.novelId, novelId),
          isNotNull(chapterSchema.scanlator),
          sql`${chapterSchema.scanlator} != ''`,
        ),
      ),
  );
  return result.map(r => r.scanlator).filter(Boolean) as string[];
};
