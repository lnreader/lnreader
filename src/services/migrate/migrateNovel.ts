import { ChapterInfo } from '@database/types';
import {
  getNovelById,
  getNovelByPath,
  insertNovelAndChapters,
} from '@database/queries/NovelQueries';
import {
  getAllNovelChapters,
  getCustomPages,
  insertChapters,
} from '@database/queries/ChapterQueries';

import { fetchNovel, fetchPage } from '@services/plugin/fetch';
import { parseChapterNumber } from '@utils/parseChapterNumber';

import {
  novelPersistence,
  type NovelPersistenceInput,
} from '@hooks/persisted/useNovel/store-helper/contracts';
import type {
  BackgroundTaskEnqueuer,
  ChapterDownload,
  MigrateNovelData,
  MigrationNovelOptions,
  MigrationNovelPreference,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import { dbManager } from '@database/db';
import {
  createNovelTriggerQueryDelete,
  createNovelTriggerQueryUpdate,
} from '@database/queryStrings/triggers';
import { getString } from '@i18n/translations';

type NumberedChapter = Pick<ChapterInfo, 'name' | 'chapterNumber'>;

const isValidChapterNumber = (value: number | null | undefined) =>
  value !== null && value !== undefined && Number.isFinite(value) && value >= 0;

// A stored number wins, 0 included; a missing or negative one falls back to
// the chapter name. Chapters with neither are left out.
const numberChapters = <T extends NumberedChapter>(
  novelName: string,
  chapters: T[],
) =>
  chapters
    .map(chapter => ({
      chapter,
      number: isValidChapterNumber(chapter.chapterNumber)
        ? (chapter.chapterNumber as number)
        : parseChapterNumber(novelName, chapter.name),
    }))
    .filter(({ number }) => isValidChapterNumber(number))
    .sort((a, b) => a.number - b.number);

export type ChapterMatch<F, T> = { from: F; to: T };

/**
 * Pairs chapters of the current and destination novel by chapter number.
 * Chapters without a number are never paired. The inputs are not modified.
 */
export const matchChapters = <
  F extends NumberedChapter,
  T extends NumberedChapter,
>(
  fromNovelName: string,
  fromChapters: F[],
  toNovelName: string,
  toChapters: T[],
): ChapterMatch<F, T>[] => {
  const sortedFrom = numberChapters(fromNovelName, fromChapters);
  const sortedTo = numberChapters(toNovelName, toChapters);

  const matches: ChapterMatch<F, T>[] = [];
  let fromPointer = 0,
    toPointer = 0;
  while (fromPointer < sortedFrom.length && toPointer < sortedTo.length) {
    const from = sortedFrom[fromPointer];
    const to = sortedTo[toPointer];
    if (from.number < to.number) {
      ++fromPointer;
    } else if (from.number > to.number) {
      ++toPointer;
    } else {
      matches.push({ from: from.chapter, to: to.chapter });
      ++fromPointer;
      ++toPointer;
    }
  }
  return matches;
};

type SourceChapterRow = {
  id: number;
  name: string;
  chapterNumber: number | null;
  bookmark: number | null;
  unread: number | null;
  readTime: string | null;
  timeSpent: number | null;
  progress: number | null;
  isDownloaded: number | null;
};

const MIGRATE_UPDATE_BATCH_SIZE = 100;
const migrateUpdateSql = (rowCount: number) =>
  `WITH m(id, bookmark, unread, readTime, timeSpent, progress) AS (VALUES ${new Array(
    rowCount,
  )
    .fill('(?, ?, ?, ?, ?, ?)')
    .join(', ')})
   UPDATE Chapter
   SET bookmark = m.bookmark, unread = m.unread, readTime = m.readTime,
       timeSpent = COALESCE(Chapter.timeSpent, 0) + COALESCE(m.timeSpent, 0),
       progress = m.progress
   FROM m
   WHERE Chapter.id = m.id`;
const fullMigrateUpdateSql = migrateUpdateSql(MIGRATE_UPDATE_BATCH_SIZE);

// Chapters on pages that were never opened are not in the database yet, so
// they could not be matched. A page that fails to load aborts the migration
// before anything is written.
const loadAllPages = async (
  pluginId: string,
  novel: { id: number; path: string; totalPages?: number | null },
) => {
  const totalPages = novel.totalPages ?? 0;
  const loadedPages = new Set(getCustomPages(novel.id).map(({ page }) => page));
  // Some paged sources return their first page with the novel, others list it
  // only by page. With the second kind nothing is stored at this point.
  for (let page = loadedPages.size ? 2 : 1; page <= totalPages; page++) {
    const pageName = String(page);
    if (loadedPages.has(pageName)) {
      continue;
    }
    const sourcePage = await fetchPage(pluginId, novel.path, pageName);
    await insertChapters(novel.id, sourcePage.chapters, { page: pageName });
  }
};

const LEGACY_MIGRATION_OPTIONS: MigrationNovelOptions = {
  cover: 'current',
  metadata: 'current',
  redownloadChapters: true,
};

const selectMigrationValue = (
  currentValue: string | null | undefined,
  destinationValue: string | null | undefined,
  preference: MigrationNovelPreference,
) =>
  preference === 'destination'
    ? destinationValue || currentValue || ''
    : currentValue || destinationValue || '';

export const migrateNovel = async (
  {
    pluginId,
    fromNovel,
    toNovelPath,
    options = LEGACY_MIGRATION_OPTIONS,
  }: MigrateNovelData,
  setMeta: TaskProgressUpdater,
  enqueue: BackgroundTaskEnqueuer,
) => {
  setMeta(meta => ({
    ...meta,
    isRunning: true,
  }));

  // A repeated or stale task must not resurrect or overwrite from a novel
  // that an earlier migration already consumed.
  if (!getNovelById(fromNovel.id)) {
    throw new Error(`Novel ${fromNovel.id} no longer exists`);
  }

  let toNovel = await getNovelByPath(toNovelPath, pluginId);
  // A novel and its chapters are saved separately, so a failed first open can
  // leave a novel without chapters.
  if (!toNovel || getCustomPages(toNovel.id).length === 0) {
    const fetchedNovel = await fetchNovel(pluginId, toNovelPath);
    if (toNovel) {
      // The page count goes first: once chapters are stored the novel is not
      // fetched again, and a stale count would hide the remaining pages.
      const { id } = toNovel;
      const { totalPages, chapters } = fetchedNovel;
      if (totalPages) {
        await dbManager.writeRaw(tx =>
          tx.execute('UPDATE Novel SET totalPages = ? WHERE id = ?', [
            totalPages,
            id,
          ]),
        );
      }
      await insertChapters(id, chapters);
    } else {
      await insertNovelAndChapters(pluginId, fetchedNovel);
    }
    toNovel = await getNovelByPath(toNovelPath, pluginId);
  }
  if (!toNovel) {
    throw new Error(`Could not load ${toNovelPath} from ${pluginId}`);
  }
  const destination = toNovel;
  await loadAllPages(pluginId, destination);
  const toChapters = await getAllNovelChapters(destination.id);
  if (!toChapters.length) {
    throw new Error(
      getString('browseScreen.migration.noDestinationChapters', {
        name: destination.name,
      }),
    );
  }

  // One transaction, with the source novel deleted last: a failure rolls
  // everything back and leaves the source novel and its progress untouched.
  // writeRaw, not write: Drizzle's op-sqlite transaction commits before an
  // async body finishes, so it would not roll anything back.
  const { fromChapters, matches } = await dbManager.writeRaw(async tx => {
    // Read inside the transaction: progress saved while the destination was
    // being fetched must not be lost when the source chapters are deleted.
    const sourceChapters = (
      await tx.execute(
        `SELECT id, name, chapterNumber, bookmark, unread, readTime, timeSpent,
                progress, isDownloaded
         FROM Chapter WHERE novelId = ? ORDER BY id`,
        [fromNovel.id],
      )
    ).rows as unknown as SourceChapterRow[];
    const chapterMatches = matchChapters(
      fromNovel.name,
      sourceChapters,
      destination.name,
      toChapters,
    );

    await tx.execute(
      `UPDATE Novel
       SET cover = ?, summary = ?, author = ?, artist = ?, status = ?,
           genres = ?, inLibrary = 1
       WHERE id = ?`,
      [
        selectMigrationValue(fromNovel.cover, destination.cover, options.cover),
        selectMigrationValue(
          fromNovel.summary,
          destination.summary,
          options.metadata,
        ),
        selectMigrationValue(
          fromNovel.author,
          destination.author,
          options.metadata,
        ),
        selectMigrationValue(
          fromNovel.artist,
          destination.artist,
          options.metadata,
        ),
        selectMigrationValue(
          fromNovel.status,
          destination.status,
          options.metadata,
        ),
        selectMigrationValue(
          fromNovel.genres,
          destination.genres,
          options.metadata,
        ),
        destination.id,
      ],
    );
    // A destination already in a category keeps its own link, so carry the pin
    // over to it before the old links go.
    await tx.execute(
      'UPDATE NovelCategory SET pinned = 1 WHERE novelId = ? AND categoryId IN (SELECT categoryId FROM NovelCategory WHERE novelId = ? AND pinned = 1)',
      [destination.id, fromNovel.id],
    );
    // OR IGNORE: the destination may already sit in one of the same categories.
    await tx.execute(
      'UPDATE OR IGNORE NovelCategory SET novelId = ? WHERE novelId = ?',
      [destination.id, fromNovel.id],
    );
    await tx.execute('DELETE FROM NovelCategory WHERE novelId = ?', [
      fromNovel.id,
    ]);
    // Both triggers recompute the novel's counters once per chapter row, which
    // is quadratic here. Dropping them is rolled back with the transaction.
    await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats_on_update');
    await tx.execute('DROP TRIGGER IF EXISTS update_novel_stats_on_delete');
    for (let i = 0; i < chapterMatches.length; i += MIGRATE_UPDATE_BATCH_SIZE) {
      const batch = chapterMatches.slice(i, i + MIGRATE_UPDATE_BATCH_SIZE);
      await tx.execute(
        batch.length === MIGRATE_UPDATE_BATCH_SIZE
          ? fullMigrateUpdateSql
          : migrateUpdateSql(batch.length),
        batch.flatMap(({ from, to }) => [
          to.id,
          from.bookmark,
          from.unread,
          from.readTime,
          from.timeSpent,
          from.progress,
        ]),
      );
    }
    await tx.execute('DELETE FROM Chapter WHERE novelId = ?', [fromNovel.id]);
    const { rowsAffected } = await tx.execute(
      'DELETE FROM Novel WHERE id = ?',
      [fromNovel.id],
    );
    if (!rowsAffected) {
      throw new Error(`Novel ${fromNovel.id} no longer exists`);
    }
    await tx.execute(createNovelTriggerQueryUpdate);
    await tx.execute(createNovelTriggerQueryDelete);
    if (chapterMatches.length) {
      // No-op write that fires the restored trigger once, refreshing the
      // destination's counters from the migrated chapters.
      await tx.execute('UPDATE Chapter SET unread = unread WHERE id = ?', [
        chapterMatches[0].to.id,
      ]);
    }
    return { fromChapters: sourceChapters, matches: chapterMatches };
  });

  const fromPersistenceInput: NovelPersistenceInput = {
    pluginId: fromNovel.pluginId,
    novelPath: fromNovel.path,
  };
  const toPersistenceInput: NovelPersistenceInput = {
    pluginId: destination.pluginId,
    novelPath: destination.path,
  };

  novelPersistence.copySettings(fromPersistenceInput, toPersistenceInput);

  const lastRead = novelPersistence.readLastRead(fromPersistenceInput);
  const lastReadMatch = lastRead
    ? matches.find(({ from }) => from.id === lastRead.id)
    : undefined;
  if (lastReadMatch) {
    novelPersistence.writeLastRead(toPersistenceInput, lastReadMatch.to);
  }

  const chaptersToDownload: ChapterDownload[] = options.redownloadChapters
    ? matches
        .filter(({ from }) => from.isDownloaded)
        .map(({ to }) => ({ chapterId: to.id, chapterName: to.name }))
    : [];

  if (chaptersToDownload.length) {
    enqueue({
      name: 'DOWNLOAD_CHAPTER',
      data: {
        novelName: destination.name,
        novelId: destination.id,
        pluginId: destination.pluginId,
        chapters: chaptersToDownload,
      },
    });
  }

  const matchedFromIds = new Set(matches.map(({ from }) => from.id));
  const unmatchedReadChapters = fromChapters.filter(
    chapter => chapter.unread === 0 && !matchedFromIds.has(chapter.id),
  ).length;

  setMeta(meta => ({
    ...meta,
    isRunning: false,
    completionText: unmatchedReadChapters
      ? getString('browseScreen.migration.unmatchedReadChapters', {
          count: unmatchedReadChapters,
        })
      : meta.completionText,
  }));
};
