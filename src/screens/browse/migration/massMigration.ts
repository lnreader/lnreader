import type { NovelInfo } from '@database/types';
import type { NovelItem } from '@plugins/types';
import type {
  BackgroundTask,
  MigrationNovelOptions,
} from '@services/backgroundTasks';

// Edition labels sources append to the same work, e.g. "Title (Web Novel)".
const EDITION_TAGS = [
  'web novel',
  'webnovel',
  'light novel',
  'novel',
  'wn',
  'ln',
  'raw',
  'mtl',
  'official',
];
const EDITION_TAG_PATTERN = EDITION_TAGS.join('|');
const BRACKETED_TAG = new RegExp(
  `\\s*[([{（【]\\s*(?:${EDITION_TAG_PATTERN})\\s*[)\\]}）】]\\s*$`,
  'u',
);
const TRAILING_TAG = new RegExp(
  `(?:\\s+|\\s*[-–—:|]\\s*)(?:${EDITION_TAG_PATTERN})\\s*$`,
  'u',
);

export const normalizeNovelTitle = (title: string) => {
  let normalized = title.normalize('NFKC').toLowerCase().trim();
  let previous;
  do {
    previous = normalized;
    normalized = normalized
      .replace(BRACKETED_TAG, '')
      .replace(TRAILING_TAG, '')
      .trim();
  } while (normalized !== previous && normalized);
  normalized = normalized
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // A title made only of punctuation or tags would otherwise match any other.
  return normalized || title.normalize('NFKC').toLowerCase().trim();
};

export type TitleMatch =
  | { kind: 'matched'; novel: NovelItem }
  | { kind: 'ambiguous'; novels: NovelItem[] }
  | { kind: 'none' };

export const findTitleMatch = (
  title: string,
  candidates: NovelItem[],
): TitleMatch => {
  const target = normalizeNovelTitle(title);
  const seenPaths = new Set<string>();
  const matches = candidates.filter(candidate => {
    if (seenPaths.has(candidate.path)) return false;
    seenPaths.add(candidate.path);
    return normalizeNovelTitle(candidate.name) === target;
  });
  if (matches.length === 1) return { kind: 'matched', novel: matches[0] };
  if (matches.length > 1) return { kind: 'ambiguous', novels: matches };
  return { kind: 'none' };
};

/** A library novel to migrate; rows read from the Novel table carry its count. */
export type MigrationSourceNovel = NovelInfo & {
  totalChapters?: number | null;
};

export type MassMigrationSearch =
  | { state: 'pending' }
  | { state: 'searching' }
  | { state: 'done'; candidates: NovelItem[]; match: TitleMatch }
  | { state: 'failed'; error: string };

export type MassMigrationRow = {
  novel: MigrationSourceNovel;
  search: MassMigrationSearch;
  /** The confirmed destination. Undefined means the novel is skipped. */
  destination?: NovelItem;
};

/**
 * The destination to preselect for a finished search: only a single exact
 * title match that is not already in the library and that no other novel in
 * the batch also matched.
 */
export const proposeDestinations = (
  rows: MassMigrationRow[],
  isInLibrary: (path: string) => boolean,
): MassMigrationRow[] => {
  const matchedPaths = rows.flatMap(row =>
    row.search.state === 'done' && row.search.match.kind === 'matched'
      ? [row.search.match.novel.path]
      : [],
  );
  const isShared = (path: string) =>
    matchedPaths.indexOf(path) !== matchedPaths.lastIndexOf(path);
  return rows.map(row => {
    if (row.search.state !== 'done' || row.search.match.kind !== 'matched') {
      return { ...row, destination: undefined };
    }
    const { novel } = row.search.match;
    return {
      ...row,
      destination:
        isInLibrary(novel.path) || isShared(novel.path) ? undefined : novel,
    };
  });
};

/** Another novel in the batch already migrates to this destination. */
export const isDestinationTaken = (
  rows: MassMigrationRow[],
  sourceNovelId: number,
  path: string,
) =>
  rows.some(
    row => row.novel.id !== sourceNovelId && row.destination?.path === path,
  );

export const buildMigrationTasks = (
  pluginId: string,
  rows: MassMigrationRow[],
  options: MigrationNovelOptions,
): BackgroundTask[] =>
  rows.flatMap(row =>
    row.destination
      ? [
          {
            name: 'MIGRATE_NOVEL' as const,
            data: {
              pluginId,
              fromNovel: row.novel,
              toNovelPath: row.destination.path,
              options,
            },
          },
        ]
      : [],
  );

const wait = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Runs `work` for one item at a time with a pause between items, so a source
 * is not hit with a burst of searches. A failing item does not stop the rest;
 * `shouldStop` ends the run early, e.g. when the screen closes.
 */
export const runSequentially = async <T>(
  items: T[],
  work: (item: T, index: number) => Promise<void>,
  { delayMs, shouldStop }: { delayMs: number; shouldStop: () => boolean },
) => {
  for (let index = 0; index < items.length; index++) {
    if (shouldStop()) return;
    if (index > 0) {
      await wait(delayMs);
      if (shouldStop()) return;
    }
    try {
      await work(items[index], index);
    } catch {
      // `work` reports its own failure; the batch carries on.
    }
  }
};
