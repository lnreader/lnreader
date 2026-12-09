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
import {
  CHAPTER_BATCH_SIZE,
  ChapterFilterKey,
  ChapterOrderKey,
} from '@database/constants';
import { chapterFilterToSQL, chapterOrderToSQL } from '@database/utils/parser';
import { castInt } from '@database/manager/manager';
import {
  createNovelTriggerQueryUpdate,
  updateNovelChapterStatsById,
} from '@database/queryStrings/triggers';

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

type InsertChaptersOptions = {
  page?: string;
  touchUpdatedTime?: boolean;
  preferNullReleaseTime?: boolean;
  /**
   * The last read chapter as saved outside the database. It is written with
   * the chapters: once they are stored, the app trusts their reading state,
   * so a separate write that never ran would lose the reader's place.
   */
  lastRead?: ChapterInfo;
};

const toChapterRows = (
  novelId: number,
  chapters: ChapterItem[],
  options?: InsertChaptersOptions,
) =>
  chapters.map((c, index) => {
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

type ChapterWriteRow = ReturnType<typeof toChapterRows>[number];

const chapterWrites = new Map<number, Promise<unknown>>();

// The legacy save has several database tasks. Keep their order with a
// refresh of the same novel, even when that refresh can use one transaction.
const writeChapterList = async <T>(
  novelId: number,
  save: () => Promise<T>,
): Promise<T> => {
  const pending = (chapterWrites.get(novelId) ?? Promise.resolve()).then(
    save,
    save,
  );
  chapterWrites.set(novelId, pending);
  try {
    return await pending;
  } finally {
    if (chapterWrites.get(novelId) === pending) {
      chapterWrites.delete(novelId);
    }
  }
};

// Only values with the same interpretation in a SQLite binding and JSON
// take the merge path. The existing prepared-row path handles other inputs.
const isComparableText = (value: unknown) =>
  typeof value === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(value);

/** Apply one source listing and identify new paths in the same transaction. */
const mergeChapterList = async (
  novelId: number,
  rows: ChapterWriteRow[],
): Promise<string[] | null> => {
  if (!Number.isSafeInteger(novelId) || rows.length < 2) {
    return null;
  }

  if (
    rows.some(
      row =>
        !isComparableText(row.path) ||
        !isComparableText(row.name) ||
        (row.releaseTime !== null && !isComparableText(row.releaseTime)) ||
        !Number.isSafeInteger(row.chapterNumber) ||
        !isComparableText(row.page) ||
        (row.scanlator !== null && !isComparableText(row.scanlator)),
    ) ||
    new Set(rows.map(row => row.path)).size !== rows.length
  ) {
    return null;
  }

  const encode = (chapterRows: typeof rows) =>
    JSON.stringify(
      chapterRows.map(row => [
        row.path,
        row.name,
        row.releaseTime,
        row.chapterNumber,
        row.page,
        row.position,
        row.scanlator,
      ]),
    );
  let payload: string;
  try {
    payload = encode(rows);
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
  return dbManager.writeRaw(async tx => {
    const deltaResult = await tx.execute(
      `SELECT input.key AS position, stored.id,
         stored.name IS NOT json_extract(input.value, '$[1]') AS renamed
       FROM jsonb_each(?) AS input
       LEFT JOIN Chapter AS stored
         ON stored.novelId = ? AND stored.path = json_extract(input.value, '$[0]')
       WHERE stored.id IS NULL OR NOT (
         stored.name IS json_extract(input.value, '$[1]')
         AND stored.releaseTime IS COALESCE(NULLIF(json_extract(input.value, '$[2]'), ''), stored.releaseTime)
         AND stored.chapterNumber IS json_extract(input.value, '$[3]')
         AND stored.page IS json_extract(input.value, '$[4]')
         AND stored.position IS json_extract(input.value, '$[5]')
         AND stored.scanlator IS json_extract(input.value, '$[6]')
       )
       ORDER BY input.key`,
      [payload, novelId],
    );
    const delta = deltaResult.rows.map(({ position, id, renamed }) => {
      const chapter = typeof position === 'number' ? rows[position] : undefined;
      if (
        !chapter ||
        (id !== null && typeof id !== 'number') ||
        (renamed !== 0 && renamed !== 1)
      ) {
        throw new Error('Invalid chapter comparison result');
      }
      return { chapter, id, renamed };
    });
    if (!delta.length) {
      return [];
    }

    const renamedIds = delta.flatMap(({ id, renamed }) =>
      id !== null && renamed === 1 ? [id] : [],
    );
    const markRenames = async () => {
      for (const ids of chunkChapterIds(renamedIds)) {
        await tx.execute(
          `UPDATE Chapter SET updatedTime = strftime('%Y-%m-%dT%H:%M:%fZ','now')
           WHERE id IN (${ids.map(() => '?').join(', ')})`,
          ids,
        );
      }
    };
    if (renamedIds.length > 1) {
      await withChapterUpdateTriggerSuspended(tx, async () => {
        await markRenames();
        await tx.execute(updateNovelChapterStatsById, [novelId]);
      });
    } else {
      await markRenames();
    }

    await tx.execute(
      `INSERT INTO Chapter
        (novelId, path, name, releaseTime, chapterNumber, page, position, scanlator, updatedTime)
       SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'),
           json_extract(value, '$[2]'), json_extract(value, '$[3]'),
           json_extract(value, '$[4]'), json_extract(value, '$[5]'),
           json_extract(value, '$[6]'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM jsonb_each(?) WHERE true
       ORDER BY key
       ON CONFLICT (novelId, path) DO UPDATE SET
         page = excluded.page, position = excluded.position, name = excluded.name,
         releaseTime = COALESCE(NULLIF(excluded.releaseTime, ''), Chapter.releaseTime),
         chapterNumber = excluded.chapterNumber, scanlator = excluded.scanlator`,
      [
        novelId,
        delta.length === rows.length
          ? payload
          : encode(delta.map(change => change.chapter)),
      ],
    );
    return delta
      .filter(change => change.id === null)
      .map(change => change.chapter.path);
  });
};

const saveChapterRows = async (
  novelId: number,
  rows: ChapterWriteRow[],
  touchUpdatedTime = false,
  lastRead?: ChapterInfo,
): Promise<void> => {
  const nowSql = sql`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

  // Existing chapters only reach the Updates tab when renamed (e.g. a plugin
  // drops its "🔒" locked marker once the chapter becomes free). Metadata
  // changes (release time, position, page, number) never touch updatedTime.
  let renamedPaths: string[] = [];
  if (touchUpdatedTime) {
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
  if (renamedPaths.length > 1) {
    await withoutChapterUpdateTrigger(async tx => {
      for (let i = 0; i < renamedPaths.length; i += CHAPTER_ID_BATCH_SIZE) {
        const paths = renamedPaths.slice(i, i + CHAPTER_ID_BATCH_SIZE);
        await tx.execute(
          `UPDATE Chapter
           SET updatedTime = strftime('%Y-%m-%dT%H:%M:%fZ','now')
           WHERE novelId = ? AND path IN (${paths.map(() => '?').join(', ')})`,
          [novelId, ...paths],
        );
      }
      await tx.execute(updateNovelChapterStatsById, [novelId]);
    });
  } else if (renamedPaths.length) {
    await dbManager.write(async tx => {
      await tx
        .update(chapterSchema)
        .set({ updatedTime: nowSql })
        .where(
          and(
            eq(chapterSchema.novelId, novelId),
            eq(chapterSchema.path, renamedPaths[0]),
          ),
        )
        .run();
    });
  }

  // An empty incoming releaseTime keeps the stored one (best-effort dates).
  const releaseTimeSql = sql`COALESCE(NULLIF(excluded.releaseTime, ''), ${chapterSchema.releaseTime})`;

  type Batch = Parameters<typeof dbManager.batch<(typeof rows)[number]>>;
  const upsertChapter: Batch[1] = (tx, ph) =>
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
        ...(touchUpdatedTime ? { updatedTime: nowSql } : {}),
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
      .prepare();

  const restoreLastRead: Batch[2] =
    lastRead &&
    (tx =>
      tx
        .update(chapterSchema)
        .set({
          bookmark: lastRead.bookmark,
          unread: lastRead.unread,
          readTime: lastRead.readTime,
          progress: lastRead.progress ?? null,
          timeSpent: lastRead.timeSpent,
        })
        .where(
          and(
            eq(chapterSchema.novelId, novelId),
            eq(chapterSchema.path, lastRead.path),
          ),
        ));

  await dbManager.batch(rows, upsertChapter, restoreLastRead);
};

/** Insert or update chapters from an import or reader page. */
export const insertChapters = async (
  novelId: number,
  chapters?: ChapterItem[],
  options?: InsertChaptersOptions,
): Promise<void> => {
  if (!chapters?.length) {
    return;
  }
  const rows = toChapterRows(novelId, chapters, options);
  await writeChapterList(novelId, () =>
    saveChapterRows(
      novelId,
      rows,
      options?.touchUpdatedTime,
      options?.lastRead,
    ),
  );
};

/** Refresh a listing and return the paths that should get a new download. */
export const refreshChapterList = async (
  novelId: number,
  chapters: ChapterItem[],
  page?: string,
): Promise<string[]> => {
  if (!chapters.length) {
    return [];
  }
  const rows = toChapterRows(novelId, chapters, { page });
  return writeChapterList(novelId, async () => {
    const merged = await mergeChapterList(novelId, rows);
    if (merged !== null) {
      return merged;
    }

    const paths = [...new Set(rows.map(row => row.path))];
    const stored = await dbManager
      .select({ path: chapterSchema.path })
      .from(chapterSchema)
      .where(
        and(
          eq(chapterSchema.novelId, novelId),
          inArray(chapterSchema.path, paths),
        ),
      )
      .all();
    const storedPaths = new Set(stored.map(row => row.path));
    const newPaths = paths.filter(path => !storedPaths.has(path));
    await saveChapterRows(novelId, rows, true);
    return newPaths;
  });
};

export const markChapterRead = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: false })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

export const markChaptersRead = async (chapterIds: number[]): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ unread: false })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

export const markChapterUnread = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: true })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

export const markChaptersUnread = async (
  chapterIds: number[],
): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ unread: true })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

const withChapterUpdateTriggerSuspended = async (
  tx: Transaction,
  work: () => Promise<void>,
): Promise<void> => {
  await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats_on_update');
  await work();
  await tx.execute(createNovelTriggerQueryUpdate);
};

/**
 * Runs bulk chapter updates with the per-row update trigger suspended.
 *
 * The trigger recounts a novel's chapters once per changed row, which is
 * quadratic for large novels; callers must fix the affected aggregates
 * themselves. `fn` runs raw SQL, which hot bulk updates need.
 */
export const withoutChapterUpdateTrigger = async (
  fn: (tx: Transaction) => Promise<void>,
): Promise<void> => {
  try {
    await dbManager.writeRaw(tx =>
      withChapterUpdateTriggerSuspended(tx, () => fn(tx)),
    );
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
  await withoutChapterUpdateTrigger(async tx => {
    await tx.execute(
      `UPDATE Chapter SET unread = 0 WHERE novelId IN (${placeholders(ids)})`,
      ids,
    );
    await tx.execute(
      `UPDATE Novel SET chaptersUnread = 0 WHERE id IN (${placeholders(ids)})`,
      ids,
    );
  });
};

export const markAllChaptersUnread = async (
  novelIds: number | number[],
): Promise<void> => {
  const ids = toIdList(novelIds);
  if (!ids.length) {
    return;
  }
  await withoutChapterUpdateTrigger(async tx => {
    await tx.execute(
      `UPDATE Chapter SET unread = 1, progress = 0 WHERE novelId IN (${placeholders(
        ids,
      )})`,
      ids,
    );
    await tx.execute(
      `UPDATE Novel
       SET chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id)
       WHERE id IN (${placeholders(ids)})`,
      ids,
    );
  });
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
      .set({ progress })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

export const updateChapterProgressByIds = async (
  chapterIds: number[],
  progress: number,
): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ progress })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

export const bookmarkChapter = async (chapterId: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ bookmark: sql`NOT ${chapterSchema.bookmark}` })
      .where(eq(chapterSchema.id, chapterId))
      .run();
  });
};

export const bookmarkChapters = async (chapterIds: number[]): Promise<void> => {
  if (!chapterIds.length) {
    return;
  }
  await dbManager.write(async tx => {
    for (const ids of chunkChapterIds(chapterIds)) {
      await tx
        .update(chapterSchema)
        .set({ bookmark: sql`NOT ${chapterSchema.bookmark}` })
        .where(inArray(chapterSchema.id, ids))
        .run();
    }
  });
};

export const markPreviuschaptersRead = async (
  chapterId: number,
  novelId: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: false })
      .where(
        and(
          lte(chapterSchema.id, chapterId),
          eq(chapterSchema.novelId, novelId),
        ),
      )
      .run();
  });
};

export const markPreviousChaptersUnread = async (
  chapterId: number,
  novelId: number,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(chapterSchema)
      .set({ unread: true, progress: 0 })
      .where(
        and(
          lte(chapterSchema.id, chapterId),
          eq(chapterSchema.novelId, novelId),
        ),
      )
      .run();
  });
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

const chapterConditions = (
  novelId: number,
  page?: string,
  filter?: ChapterFilterKey[],
  excludedScanlators?: string[],
) =>
  and(
    eq(chapterSchema.novelId, novelId),
    page === undefined ? undefined : eq(chapterSchema.page, page),
    chapterFilterToSQL(filter),
    scanlatorFilterToSQL(excludedScanlators),
  );

const novelChaptersQuery = (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  limit = CHAPTER_BATCH_SIZE,
  excludedScanlators?: string[],
) =>
  dbManager
    .select()
    .from(chapterSchema)
    .where(
      chapterConditions(novelId, page || undefined, filter, excludedScanlators),
    )
    .orderBy(chapterOrderToSQL(sort))
    .limit(limit);

export const getNovelChapters = (
  ...args: Parameters<typeof novelChaptersQuery>
): Promise<ChapterInfo[]> => novelChaptersQuery(...args).all();

export const getNovelChaptersSync = (
  ...args: Parameters<typeof novelChaptersQuery>
): ChapterInfo[] => dbManager.allSync(novelChaptersQuery(...args));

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
    .orderBy(desc(chapterSchema.readTime), desc(chapterSchema.id))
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
  const conditions = chapterConditions(
    novelId,
    page || '1',
    filter,
    excludedScanlators,
  );

  const query = dbManager
    .select()
    .from(chapterSchema)
    .where(conditions)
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
  const conditions = chapterConditions(
    novelId,
    page || '1',
    filter,
    excludedScanlators,
  );

  const rows = await dbManager
    .select({ id: chapterSchema.id })
    .from(chapterSchema)
    .where(conditions)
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
  const conditions = chapterConditions(
    novelId,
    page,
    filter,
    excludedScanlators,
  );

  return dbManager.$count(chapterSchema, conditions);
};

export const getChapterCountSync = (
  novelId: number,
  page: string = '1',
  filter?: ChapterFilterKey[],
  excludedScanlators?: string[],
): number => {
  const conditions = chapterConditions(
    novelId,
    page,
    filter,
    excludedScanlators,
  );

  // Using count(*) as name because the current drizzle version generates wrong type
  const result = dbManager.getSync(
    dbManager
      .select({ 'count(*)': count() })
      .from(chapterSchema)
      .where(conditions),
  );

  return result?.['count(*)'] ?? 0;
};

export const getPageChaptersBatched = (
  novelId: number,
  sort?: ChapterOrderKey,
  filter?: ChapterFilterKey[],
  page?: string,
  batch: number = 0,
  excludedScanlators?: string[],
) => {
  return getPageChapters(
    novelId,
    sort,
    filter,
    page,
    batch * CHAPTER_BATCH_SIZE,
    CHAPTER_BATCH_SIZE,
    excludedScanlators,
  );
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
    .orderBy(desc(chapterSchema.updatedTime), desc(chapterSchema.id))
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
      .orderBy(desc(chapterSchema.updatedTime), desc(chapterSchema.id))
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
