import * as DocumentPicker from 'expo-document-picker';
import {
  eq,
  and,
  or,
  like,
  desc,
  sql,
  inArray,
  notInArray,
  ne,
  getColumns,
  is,
  SQL,
} from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Scalar, Transaction } from '@op-engineering/op-sqlite';

import { fetchNovel } from '@services/plugin/fetch';
import { insertChapters } from './ChapterQueries';
import { updateNovelSchedule } from '@services/updates/novelSchedule';

import { showToast } from '@utils/showToast';
import { getString } from '@i18n/translations';
import {
  BackupNovel,
  DBNovelInfo,
  NovelInfo,
  type RestoredNovelMapping,
} from '../types';
import { SourceNovel } from '@plugins/types';
import { NOVEL_STORAGE, ROOT_STORAGE } from '@utils/Storages';
import { downloadFile } from '@plugins/helpers/fetch';
import { getPlugin } from '@plugins/pluginManager';
import { dbManager } from '@database/db';
import {
  novelSchema,
  novelCategorySchema,
  categorySchema,
  chapterSchema,
} from '@database/schema';
import type { QueryExecutor } from '@database/manager/manager.d';
import { getLibraryDefaultCategoryId } from '@hooks/persisted/useSettings';
import NativeFile from '@modules/native-file';
import { BUILT_IN_CATEGORY_IDS } from '@database/constants';
import {
  createNovelTriggerQueryDelete,
  createNovelTriggerQueryInsert,
} from '@database/queryStrings/triggers';

const getBuiltInDefaultCategory = async (tx: QueryExecutor) => {
  const defaultCategory = await tx
    .select({ id: categorySchema.id })
    .from(categorySchema)
    .where(eq(categorySchema.id, BUILT_IN_CATEGORY_IDS.default))
    .get();

  return defaultCategory ? [defaultCategory] : [];
};

const getCategoriesForNewNovel = async (
  tx: QueryExecutor,
  categoryIds?: number[],
) => {
  if (categoryIds !== undefined) {
    if (categoryIds.length) {
      const selectedCategories = await tx
        .select({ id: categorySchema.id })
        .from(categorySchema)
        .where(inArray(categorySchema.id, categoryIds))
        .all();

      if (selectedCategories.length) {
        return selectedCategories;
      }
    }

    return getBuiltInDefaultCategory(tx);
  }

  const preferredCategoryId = getLibraryDefaultCategoryId();

  if (preferredCategoryId) {
    const preferredCategory = await tx
      .select({ id: categorySchema.id })
      .from(categorySchema)
      .where(eq(categorySchema.id, preferredCategoryId))
      .get();

    if (preferredCategory) {
      return [preferredCategory];
    }
  }

  return getBuiltInDefaultCategory(tx);
};

const getCategoryForNewNovel = async (tx: QueryExecutor) =>
  (await getCategoriesForNewNovel(tx))[0];

/**
 * Inserts a novel and its chapters into the database using Drizzle ORM.
 * Also handles downloading the novel cover if available.
 */
export const insertNovelAndChapters = async (
  pluginId: string,
  sourceNovel: SourceNovel,
): Promise<number | undefined> => {
  const result = await dbManager.write(async tx => {
    return tx
      .insert(novelSchema)
      .values({
        path: sourceNovel.path,
        pluginId,
        name: sourceNovel.name,
        cover: sourceNovel.cover || null,
        summary: sourceNovel.summary || null,
        author: sourceNovel.author || null,
        artist: sourceNovel.artist || null,
        status: sourceNovel.status || null,
        genres: sourceNovel.genres || null,
        totalPages: sourceNovel.totalPages || 0,
      })
      .onConflictDoNothing()
      .returning()
      .all();
  });

  const novelId = result?.[0]?.id;

  if (novelId) {
    if (sourceNovel.cover) {
      const novelDir = NOVEL_STORAGE + '/' + pluginId + '/' + novelId;
      const novelCoverPath = novelDir + '/cover.png';
      const novelCoverUri = 'file://' + novelCoverPath;

      try {
        await NativeFile.mkdir(novelDir);
        await downloadFile(
          sourceNovel.cover,
          novelCoverPath,
          getPlugin(pluginId)?.imageRequestInit,
        );
        await dbManager.write(async tx => {
          await tx
            .update(novelSchema)
            .set({ cover: novelCoverUri })
            .where(eq(novelSchema.id, novelId))
            .run();
        });
      } catch (error) {
        const httpStatus =
          error instanceof Error
            ? /^Failed to download: ([1-5]\d{2})$/.exec(error.message)?.[1]
            : undefined;
        showToast(
          httpStatus
            ? getString('novelScreen.coverDownloadHttpError', {
                status: httpStatus,
              })
            : getString('novelScreen.coverDownloadError'),
        );
      }
    }
    await insertChapters(novelId, sourceNovel.chapters);
  }
  return novelId;
};

export const getAllNovels = async (): Promise<NovelInfo[]> => {
  return dbManager.select().from(novelSchema).all();
};

export const getNovelById = (novelId: number): DBNovelInfo | undefined => {
  return dbManager.getSync(
    dbManager.select().from(novelSchema).where(eq(novelSchema.id, novelId)),
  );
};

export const getNovelByPath = (
  novelPath: string,
  pluginId: string,
): DBNovelInfo | undefined => {
  const res = dbManager.getSync(
    dbManager
      .select()
      .from(novelSchema)
      .where(
        and(
          eq(novelSchema.path, novelPath),
          eq(novelSchema.pluginId, pluginId),
        ),
      ),
  );
  return res;
};

/**
 * Finds a stored novel by its path or a longer path below it, library entries
 * first. Shared URLs store a site's long form ("fiction/1/title") while browse
 * results use the short one ("fiction/1"), so both can name one novel.
 */
export const getNovelByPathPrefix = (
  novelPath: string,
  pluginId: string,
): DBNovelInfo | undefined =>
  dbManager.getSync(
    dbManager
      .select()
      .from(novelSchema)
      .where(
        and(
          eq(novelSchema.pluginId, pluginId),
          or(
            eq(novelSchema.path, novelPath),
            like(novelSchema.path, `${novelPath}/%`),
          ),
        ),
      )
      .orderBy(desc(novelSchema.inLibrary), novelSchema.id),
  );

/**
 * Toggles a novel's presence in the library.
 * Manages category associations and novel info retrieval if it doesn't exist.
 */
export const switchNovelToLibraryQuery = async (
  novelPath: string,
  pluginId: string,
  categoryIds?: number[],
): Promise<NovelInfo | undefined> => {
  const novel = await getNovelByPath(novelPath, pluginId);
  if (novel) {
    const newInLibrary = !novel.inLibrary;
    await dbManager.write(async tx => {
      await tx
        .update(novelSchema)
        .set({ inLibrary: newInLibrary })
        .where(eq(novelSchema.id, novel.id))
        .run();

      if (!newInLibrary) {
        // Remove from library: delete categories
        await tx
          .delete(novelCategorySchema)
          .where(eq(novelCategorySchema.novelId, novel.id))
          .run();
      } else {
        // Add to library with the selected or configured default categories.
        const categories = await getCategoriesForNewNovel(tx, categoryIds);

        if (categories.length) {
          await tx
            .insert(novelCategorySchema)
            .values(
              categories.map((category: { id: number }) => ({
                novelId: novel.id,
                categoryId: category.id,
              })),
            )
            .run();
        }

        if (novel.pluginId === 'local') {
          await tx
            .insert(novelCategorySchema)
            .values({
              novelId: novel.id,
              categoryId: BUILT_IN_CATEGORY_IDS.local,
            })
            .onConflictDoNothing()
            .run();
        }
      }
    });
    showToast(
      getString(
        newInLibrary
          ? 'browseScreen.addedToLibrary'
          : 'browseScreen.removeFromLibrary',
      ),
    );
    if (newInLibrary) {
      await updateNovelSchedule(novel.id);
    }
    return { ...novel, inLibrary: newInLibrary };
  } else {
    const sourceNovel = await fetchNovel(pluginId, novelPath);
    const novelId = await insertNovelAndChapters(pluginId, sourceNovel);
    if (novelId) {
      await dbManager.write(async tx => {
        await tx
          .update(novelSchema)
          .set({ inLibrary: true })
          .where(eq(novelSchema.id, novelId))
          .run();

        const categories = await getCategoriesForNewNovel(tx, categoryIds);

        if (categories.length) {
          await tx
            .insert(novelCategorySchema)
            .values(
              categories.map((category: { id: number }) => ({
                novelId: novelId,
                categoryId: category.id,
              })),
            )
            .run();
        }
      });
      await updateNovelSchedule(novelId);
      showToast(getString('browseScreen.addedToLibrary'));
      return getNovelById(novelId);
    }
  }
};

/**
 * Removes multiple novels from the library and clears their categories.
 */
export const removeNovelsFromLibrary = async (novelIds: number[]) => {
  if (!novelIds.length) return;

  await dbManager.write(async tx => {
    await tx
      .update(novelSchema)
      .set({ inLibrary: false })
      .where(inArray(novelSchema.id, novelIds))
      .run();

    await tx
      .delete(novelCategorySchema)
      .where(inArray(novelCategorySchema.novelId, novelIds))
      .run();
  });
  showToast(getString('browseScreen.removeFromLibrary'));
};

export const getCachedNovels = async (): Promise<NovelInfo[]> => {
  return dbManager
    .select()
    .from(novelSchema)
    .where(eq(novelSchema.inLibrary, false))
    .all();
};

export const deleteCachedNovels = async () => {
  await dbManager.write(async tx => {
    await tx.delete(novelSchema).where(eq(novelSchema.inLibrary, false)).run();
  });
  showToast(getString('advancedSettingsScreen.cachedNovelsDeletedToast'));
};

/**
 * Update only the total pages count for a novel.
 */
export const updateNovelTotalPages = async (
  novelId: number,
  totalPages: number,
) => {
  await dbManager.write(async tx => {
    await tx
      .update(novelSchema)
      .set({ totalPages })
      .where(
        and(
          eq(novelSchema.id, novelId),
          sql`${novelSchema.totalPages} IS NOT ${totalPages}`,
        ),
      )
      .run();
  });
};

export const updateNovelInfo = async (info: NovelInfo) => {
  await dbManager.write(async tx => {
    await tx
      .update(novelSchema)
      .set({
        name: info.name,
        cover: info.cover || '',
        path: info.path,
        summary: info.summary || '',
        author: info.author || '',
        artist: info.artist || '',
        genres: info.genres || '',
        status: info.status || '',
        isLocal: info.isLocal,
      })
      .where(eq(novelSchema.id, info.id))
      .run();
  });
};

/**
 * Handles picking and saving a custom novel cover.
 */
export const pickCustomNovelCover = async (novel: NovelInfo) => {
  const image = await DocumentPicker.getDocumentAsync({ type: 'image/*' });
  if (image.assets && image.assets[0]) {
    const novelDir = NOVEL_STORAGE + '/' + novel.pluginId + '/' + novel.id;
    let novelCoverUri = 'file://' + novelDir + '/cover.png';
    if (!(await NativeFile.exists(novelDir))) {
      await NativeFile.mkdir(novelDir);
    }
    await NativeFile.copyFile(image.assets[0].uri, novelCoverUri);
    novelCoverUri += '?' + Date.now();
    await dbManager.write(async tx => {
      await tx
        .update(novelSchema)
        .set({ cover: novelCoverUri })
        .where(eq(novelSchema.id, novel.id))
        .run();
    });
    return novelCoverUri;
  }
};

export const updateNovelCategoryById = async (
  novelId: number,
  categoryIds: number[],
) => {
  await dbManager.write(async tx => {
    for (const categoryId of categoryIds) {
      await tx
        .insert(novelCategorySchema)
        .values({ novelId, categoryId })
        .onConflictDoNothing()
        .run();
    }
  });
};

/**
 * Updates categories for multiple novels. Novels outside the library join it,
 * with the same message and release schedule as `switchNovelToLibraryQuery`.
 */
export const updateNovelCategories = async (
  novelIds: number[],
  categoryIds: number[],
): Promise<void> => {
  if (!novelIds.length) return;

  const addedNovels = await dbManager.write(async tx => {
    const novelsOutsideLibrary = await tx
      .select({ id: novelSchema.id })
      .from(novelSchema)
      .where(
        and(
          inArray(novelSchema.id, novelIds),
          eq(novelSchema.inLibrary, false),
        ),
      )
      .all();

    await tx
      .update(novelSchema)
      .set({ inLibrary: true })
      .where(inArray(novelSchema.id, novelIds))
      .run();

    // Drop links to categories that are no longer selected (keeping the local
    // category). Links that stay are left alone so their pins survive.
    await tx
      .delete(novelCategorySchema)
      .where(
        and(
          inArray(novelCategorySchema.novelId, novelIds),
          ne(novelCategorySchema.categoryId, BUILT_IN_CATEGORY_IDS.local),
          categoryIds.length
            ? notInArray(novelCategorySchema.categoryId, categoryIds)
            : undefined,
        ),
      )
      .run();

    if (categoryIds.length) {
      for (const novelId of novelIds) {
        for (const categoryId of categoryIds) {
          await tx
            .insert(novelCategorySchema)
            .values({ novelId, categoryId })
            .onConflictDoNothing()
            .run();
        }
      }
    } else {
      // If no category is selected, use the preferred category and fall back
      // to the app's built-in default.
      const defaultCategory = await getCategoryForNewNovel(tx);

      if (defaultCategory) {
        for (const novelId of novelIds) {
          // Check if it already has some category (e.g. local)
          const hasCategory = await tx
            .select({ count: sql<number>`count(*)` })
            .from(novelCategorySchema)
            .where(eq(novelCategorySchema.novelId, novelId))
            .get();

          if (!hasCategory || hasCategory.count === 0) {
            await tx
              .insert(novelCategorySchema)
              .values({
                novelId: novelId,
                categoryId: defaultCategory.id,
              })
              .run();
          }
        }
      }
    }

    return novelsOutsideLibrary;
  });

  if (!addedNovels.length) return;

  showToast(getString('browseScreen.addedToLibrary'));
  for (const { id } of addedNovels) {
    await updateNovelSchedule(id);
  }
};

type RestoreColumns = { keys: string[]; columns: SQLiteColumn[] };

const getRestoreColumns = (table: SQLiteTable): RestoreColumns => {
  const entries = Object.entries(getColumns(table)).filter(
    ([key]) => key !== 'id',
  );
  // toDriverValue only reproduces Drizzle's handling of literal defaults.
  for (const [key, column] of entries) {
    if (column.defaultFn || column.onUpdateFn || is(column.default, SQL)) {
      throw new Error(
        `Restore cannot encode column "${key}": only literal defaults are supported`,
      );
    }
  }
  return {
    keys: entries.map(([key]) => key),
    columns: entries.map(([, column]) => column),
  };
};

const novelRestoreColumns = getRestoreColumns(novelSchema);
const chapterRestoreColumns = getRestoreColumns(chapterSchema);
const chapterNovelIdIndex = chapterRestoreColumns.keys.indexOf('novelId');
const chapterIsDownloadedIndex =
  chapterRestoreColumns.keys.indexOf('isDownloaded');
const chapterUnreadIndex = chapterRestoreColumns.keys.indexOf('unread');
const chapterReadTimeIndex = chapterRestoreColumns.keys.indexOf('readTime');
const chapterUpdatedTimeIndex =
  chapterRestoreColumns.keys.indexOf('updatedTime');

const quoteColumns = ({ columns }: RestoreColumns) =>
  columns.map(column => `"${column.name}"`).join(', ');

const rowPlaceholders = (columnCount: number) =>
  `(${new Array(columnCount).fill('?').join(', ')})`;

// Encodes a backup value the way Drizzle's insert builder does: a missing
// value falls back to the column default (else NULL) and booleans become 0/1.
const toDriverValue = (column: SQLiteColumn, value: unknown): Scalar => {
  const resolved = value === undefined ? (column.default ?? null) : value;
  return resolved === null
    ? null
    : (column.mapToDriverValue(resolved) as Scalar);
};

// Counters the restore computes itself, whatever the backup says.
const RESTORED_NOVEL_COUNTERS = {
  totalChapters: 0,
  chaptersDownloaded: 0,
  chaptersUnread: 0,
};

const NOVEL_UPSERT_PREFIX = `INSERT INTO Novel (${quoteColumns(
  novelRestoreColumns,
)}) VALUES ${rowPlaceholders(
  novelRestoreColumns.keys.length,
)} ON CONFLICT ("path", "pluginId") DO UPDATE SET `;

const CHAPTER_INSERT_BATCH_SIZE = 100;
const chapterInsertPrefix = `INSERT INTO Chapter (${quoteColumns(
  chapterRestoreColumns,
)}) VALUES `;
const chapterInsertSql = (rowCount: number) =>
  chapterInsertPrefix +
  new Array(rowCount)
    .fill(rowPlaceholders(chapterRestoreColumns.keys.length))
    .join(', ');
const fullChapterBatchSql = chapterInsertSql(CHAPTER_INSERT_BATCH_SIZE);

// The chapter insert trigger rewrites the novel row once per inserted chapter.
// It is suspended during restore, and these statements apply what it would
// have left behind after a novel's chapters were inserted in id order.
const NOVEL_STATS_AFTER_INSERT =
  'UPDATE Novel SET totalChapters = totalChapters + ?, chaptersDownloaded = chaptersDownloaded + ?, chaptersUnread = chaptersUnread + ?';
// The trigger keeps the first chapter that carries the latest valid date; a
// value without a valid date can only be taken while lastUpdatedAt is NULL,
// and then it blocks every later comparison.
const NOVEL_STATS_AFTER_INSERT_WITH_DATES = `${NOVEL_STATS_AFTER_INSERT},
  lastUpdatedAt = CASE
    WHEN lastUpdatedAt IS NOT NULL AND julianday(lastUpdatedAt) IS NULL
      THEN lastUpdatedAt
    WHEN lastUpdatedAt IS NOT NULL THEN COALESCE(
      (SELECT updatedTime FROM Chapter
        WHERE novelId = Novel.id AND updatedTime IS NOT NULL
          AND julianday(updatedTime) > julianday(Novel.lastUpdatedAt)
        ORDER BY julianday(updatedTime) DESC, id ASC LIMIT 1),
      lastUpdatedAt)
    ELSE (
      SELECT CASE
        WHEN julianday(firstDated.updatedTime) IS NULL
          THEN firstDated.updatedTime
        ELSE (SELECT updatedTime FROM Chapter
          WHERE novelId = Novel.id AND id >= firstDated.id
            AND julianday(updatedTime) IS NOT NULL
          ORDER BY julianday(updatedTime) DESC, id ASC LIMIT 1)
      END
      FROM (SELECT id, updatedTime FROM Chapter
        WHERE novelId = Novel.id AND updatedTime IS NOT NULL
        ORDER BY id ASC LIMIT 1) AS firstDated)
  END`;

const NOVEL_STATS_LAST_READ =
  ', lastReadAt = (SELECT MAX(readTime) FROM Chapter WHERE novelId = Novel.id)';
// The state the chapter delete trigger leaves behind once a novel has no
// chapters.
const RESET_NOVEL_STATS =
  'UPDATE Novel SET chaptersDownloaded = 0, chaptersUnread = 0, totalChapters = 0, lastReadAt = NULL, lastUpdatedAt = NULL WHERE id = ?';

// How the native restore encodes each kind of Drizzle column. It must store
// what toDriverValue stores; a kind that is not listed cannot be restored
// natively.
const NATIVE_COLUMN_ENCODINGS: Record<string, string> = {
  SQLiteBoolean: 'boolean',
  SQLiteInteger: 'plain',
  SQLiteReal: 'plain',
  SQLiteText: 'plain',
};

const getNativeRestoreColumns = (
  { keys, columns }: RestoreColumns,
  fixed: Record<string, unknown> = {},
) =>
  columns.map((column, i) => {
    const encoding = NATIVE_COLUMN_ENCODINGS[column.columnType];
    if (!encoding) {
      throw new Error(`Native restore cannot encode column "${keys[i]}"`);
    }
    return {
      key: keys[i],
      name: column.name,
      encoding,
      default: toDriverValue(column, undefined),
      ...(keys[i] in fixed ? { fixed: fixed[keys[i]] } : {}),
    };
  });

/**
 * Describes to the native restore what `_restoreNovelsAndChapters` writes. It
 * is derived from the Drizzle schema, so the native code names no column that
 * it only copies.
 */
export const getNativeRestorePlan = () => ({
  novelColumns: getNativeRestoreColumns(
    novelRestoreColumns,
    RESTORED_NOVEL_COUNTERS,
  ),
  chapterColumns: getNativeRestoreColumns(chapterRestoreColumns),
  appStorageUri: `file://${ROOT_STORAGE}`,
  novelStorageUri: `file://${NOVEL_STORAGE}`,
  resetStatsSql: RESET_NOVEL_STATS,
  statsSql: NOVEL_STATS_AFTER_INSERT,
  statsWithDatesSql: NOVEL_STATS_AFTER_INSERT_WITH_DATES,
  statsLastReadSql: NOVEL_STATS_LAST_READ,
});

/** Makes live queries see novels the native restore wrote on its own connection. */
export const notifyNovelsRestored = () =>
  dbManager.write(async tx => {
    await tx.run(
      sql`UPDATE Novel SET name = name WHERE id = (SELECT MAX(id) FROM Novel)`,
    );
    await tx.run(
      sql`UPDATE Chapter SET name = name WHERE id = (SELECT MAX(id) FROM Chapter)`,
    );
  });

const restoreNovelAndChapters = async (
  tx: Transaction,
  backupNovel: BackupNovel,
  withChapterMappings: boolean,
): Promise<RestoredNovelMapping> => {
  const { chapters, id: backupNovelId, ...novel } = backupNovel;
  const novelValues: Record<string, unknown> = {
    ...novel,
    ...RESTORED_NOVEL_COUNTERS,
  };

  // Match novels by their stable source identity, not the database-local ID.
  // Like Drizzle's onConflictDoUpdate, only keys present in the backup are
  // overwritten on conflict.
  const updatedColumns = novelRestoreColumns.columns
    .filter((_, i) => novelValues[novelRestoreColumns.keys[i]] !== undefined)
    .map(column => `"${column.name}" = excluded."${column.name}"`)
    .join(', ');
  await tx.execute(
    NOVEL_UPSERT_PREFIX + updatedColumns,
    novelRestoreColumns.columns.map((column, i) =>
      toDriverValue(column, novelValues[novelRestoreColumns.keys[i]]),
    ),
  );
  const restoredNovel = (
    await tx.execute('SELECT id FROM Novel WHERE path = ? AND pluginId = ?', [
      toDriverValue(novelSchema.path, novel.path),
      toDriverValue(novelSchema.pluginId, novel.pluginId),
    ])
  ).rows[0] as { id: number };

  if (novel.cover?.startsWith(`file://${NOVEL_STORAGE}/`)) {
    const cacheSuffix = novel.cover.match(/[?#].*$/)?.[0] ?? '';
    await tx.execute('UPDATE Novel SET cover = ? WHERE id = ?', [
      `file://${NOVEL_STORAGE}/${novel.pluginId}/${restoredNovel.id}/cover.png${cacheSuffix}`,
      restoredNovel.id,
    ]);
  }

  const { rowsAffected } = await tx.execute(
    'DELETE FROM Chapter WHERE novelId = ?',
    [restoredNovel.id],
  );
  if (rowsAffected > 0) {
    // The chapter delete trigger is suspended during restore.
    await tx.execute(RESET_NOVEL_STATS, [restoredNovel.id]);
  }

  const { keys, columns } = chapterRestoreColumns;
  let downloadedCount = 0;
  let unreadCount = 0;
  let hasReadTime = false;
  let hasUpdatedTime = false;
  // SQLite runs each insert on its own thread, so the next statement's
  // parameters are built while the previous one executes. Statements run in
  // the order they are issued; a failure is rethrown once both have settled,
  // which keeps the caller's savepoint rollback behind every statement.
  let insertError: unknown;
  let hasInsertError = false;
  let previousInsert: Promise<void> | undefined;
  for (let i = 0; i < chapters.length; i += CHAPTER_INSERT_BATCH_SIZE) {
    const batch = chapters.slice(i, i + CHAPTER_INSERT_BATCH_SIZE);
    const params: Scalar[] = [];
    for (const chapter of batch) {
      const values = chapter as unknown as Record<string, unknown>;
      for (let c = 0; c < keys.length; c++) {
        if (c === chapterNovelIdIndex) {
          params.push(restoredNovel.id);
          continue;
        }
        const value = toDriverValue(columns[c], values[keys[c]]);
        if (c === chapterIsDownloadedIndex) {
          if (value === 1) downloadedCount++;
        } else if (c === chapterUnreadIndex) {
          if (value === 1) unreadCount++;
        } else if (c === chapterReadTimeIndex) {
          if (value !== null) hasReadTime = true;
        } else if (c === chapterUpdatedTimeIndex) {
          if (value !== null) hasUpdatedTime = true;
        }
        params.push(value);
      }
    }
    const insert = tx
      .execute(
        batch.length === CHAPTER_INSERT_BATCH_SIZE
          ? fullChapterBatchSql
          : chapterInsertSql(batch.length),
        params,
      )
      .then(
        () => {},
        error => {
          if (!hasInsertError) {
            hasInsertError = true;
            insertError = error;
          }
        },
      );
    await previousInsert;
    previousInsert = insert;
    if (hasInsertError) {
      break;
    }
  }
  await previousInsert;
  if (hasInsertError) {
    throw insertError;
  }

  if (chapters.length > 0) {
    const baseStats = hasUpdatedTime
      ? NOVEL_STATS_AFTER_INSERT_WITH_DATES
      : NOVEL_STATS_AFTER_INSERT;
    const lastReadClause = hasReadTime ? NOVEL_STATS_LAST_READ : '';
    await tx.execute(`${baseStats}${lastReadClause} WHERE id = ?`, [
      chapters.length,
      downloadedCount,
      unreadCount,
      restoredNovel.id,
    ]);
  }

  const chapterMappings: RestoredNovelMapping['chapters'] = [];
  if (withChapterMappings && chapters.length > 0) {
    const restoredChapters = (
      await tx.execute('SELECT id, path FROM Chapter WHERE novelId = ?', [
        restoredNovel.id,
      ])
    ).rows as { id: number; path: string }[];
    const restoredIdsByPath = new Map(
      restoredChapters.map(chapter => [chapter.path, chapter.id]),
    );
    for (const chapter of chapters) {
      const restoredChapterId = restoredIdsByPath.get(chapter.path);
      if (restoredChapterId !== undefined) {
        chapterMappings.push({
          backupChapterId: chapter.id,
          restoredChapterId,
        });
      }
    }
  }

  return {
    pluginId: novel.pluginId,
    backupNovelId,
    restoredNovelId: restoredNovel.id,
    chapters: chapterMappings,
  };
};

export type RestoreNovelResult =
  | { mapping: RestoredNovelMapping; error?: undefined }
  | { mapping?: undefined; error: unknown };

/**
 * Restores novels and their chapters from backup objects in one transaction.
 * Each novel is isolated in a savepoint, so a failing novel is rolled back
 * without affecting the others. Results are returned in input order.
 *
 * Chapter id mappings are only needed to move downloaded chapter files, and
 * reading them back costs one row per chapter; pass `withChapterMappings:
 * false` to leave `mapping.chapters` empty.
 */
export const _restoreNovelsAndChapters = async (
  backupNovels: BackupNovel[],
  { withChapterMappings = true }: { withChapterMappings?: boolean } = {},
): Promise<RestoreNovelResult[]> => {
  if (!backupNovels.length) return [];

  try {
    return await writeRestoreBatch(backupNovels, withChapterMappings);
  } catch (error) {
    // A rollback normally brings the suspended trigger back with it. If the
    // transaction was instead ended from outside (a statement issued on the
    // connection outside the write queue), the DROP may have been committed.
    await dbManager
      .write(async tx => {
        await tx.run(sql.raw(createNovelTriggerQueryDelete));
        await tx.run(sql.raw(createNovelTriggerQueryInsert));
      })
      .catch(() => {});
    throw error;
  }
};

const writeRestoreBatch = (
  backupNovels: BackupNovel[],
  withChapterMappings: boolean,
): Promise<RestoreNovelResult[]> =>
  dbManager.writeRaw(async tx => {
    // The delete trigger recounts a novel's chapters once per deleted row,
    // which is quadratic when a restore replaces a large chapter list, and
    // the insert trigger rewrites the novel row once per inserted chapter.
    await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats_on_delete');
    await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats');
    const results: RestoreNovelResult[] = [];
    for (const backupNovel of backupNovels) {
      await tx.execute('SAVEPOINT restore_novel');
      try {
        const mapping = await restoreNovelAndChapters(
          tx,
          backupNovel,
          withChapterMappings,
        );
        await tx.execute('RELEASE restore_novel');
        results.push({ mapping });
      } catch (error) {
        await tx.execute('ROLLBACK TO restore_novel');
        await tx.execute('RELEASE restore_novel');
        results.push({ error });
      }
    }
    await tx.execute(createNovelTriggerQueryDelete);
    await tx.execute(createNovelTriggerQueryInsert);
    return results;
  });
