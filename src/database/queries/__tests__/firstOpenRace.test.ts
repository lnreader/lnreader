/**
 * Source: opening a novel for the first time sometimes showed "cannot rollback -
 * no transaction is active". Only op-sqlite's native object is replaced, by one
 * that keeps what the bug needs: async calls run one by one on a worker, sync
 * calls run at once on the caller, and both share one SQLite connection.
 *
 * `turns` is the timing: how many queued worker statements finish before each
 * sync call. Every combination is tried, because a phone can produce any.
 */
import Database from 'better-sqlite3';
import './mockDb';
import { setupTestDatabase, teardownTestDatabase } from './setup';
import {
  insertNovelAndChapters,
  switchNovelToLibraryQuery,
} from '../NovelQueries';
import { dbManager } from '@database/db';
import { showToast } from '@utils/showToast';

jest.mock('@hooks/persisted/useSettings', () => ({
  getLibraryDefaultCategoryId: () => undefined,
}));
// A real cover download takes far longer than one statement, so the worker has
// caught up by the time it ends.
jest.mock('@plugins/helpers/fetch', () => ({
  downloadFile: async () => {
    while (mockWorker.jobs.length) mockWorker.jobs.shift()?.();
  },
}));
jest.mock('react-native', () => ({
  NativeModules: {},
  Platform: { OS: 'android' },
}));
jest.mock('@op-engineering/op-sqlite', () => {
  (globalThis as any).__OPSQLiteProxy = { open: () => mockOpen() };
  return jest.requireActual(
    '../../../../node_modules/@op-engineering/op-sqlite/src/functions',
  );
});

type Job = () => void;
const mockWorker = {
  jobs: [] as Job[],
  turns: [] as number[],
  log: [] as string[],
  failCommit: false,
};
let sqlite: InstanceType<typeof Database>;

const run = (
  who: string,
  query: string,
  params: unknown[] = [],
  raw = false,
) => {
  const label = `${who}: ${query.trim().split(/\s+/).slice(0, 3).join(' ')}`;
  try {
    if (mockWorker.failCommit && query === 'COMMIT') {
      throw new Error('database or disk is full');
    }
    const stmt = sqlite.prepare(query);
    const bound = params.map(p => (typeof p === 'boolean' ? Number(p) : p));
    const rows = stmt.reader
      ? raw
        ? stmt.raw().all(...bound)
        : stmt.all(...bound)
      : (stmt.run(...bound), []);
    mockWorker.log.push(label);
    return raw ? rows : { rows, rowsAffected: 0 };
  } catch (error) {
    mockWorker.log.push(`${label} -> ${(error as Error).message}`);
    throw error;
  }
};
const queue = <T>(job: () => T) =>
  new Promise<T>((resolve, reject) => {
    mockWorker.jobs.push(() => {
      try {
        resolve(job());
      } catch (error) {
        reject(error);
      }
    });
  });
const mockNative = {
  executeSync: (q: string, p?: unknown[]) => {
    for (let n = mockWorker.turns.shift() ?? 0; n > 0; n--) {
      mockWorker.jobs.shift()?.();
    }
    return run('JS thread', q, p);
  },
  execute: (q: string, p?: unknown[]) =>
    queue(() => run('worker', q, p)).catch(error => {
      // Drizzle drops the promises of its own begin and commit, and Jest stops a
      // test on a dropped rejection. Leave them pending; the log keeps the error.
      if (/^(begin|commit)$/.test(q)) return new Promise(() => {});
      throw error;
    }),
  executeRaw: (q: string, p?: unknown[]) =>
    queue(() => run('worker', q, p, true)),
  executeBatch: (commands: [string, unknown[][]][]) =>
    queue(() => {
      for (const [q, rows] of commands) {
        for (const row of rows) run('worker', q, row);
      }
      return { rowsAffected: 0 };
    }),
  flushPendingReactiveQueries: async () => {},
  close: () => sqlite.close(),
};

const mockOpen = () => {
  sqlite = new Database(':memory:');
  return mockNative;
};

const chapters = Array.from({ length: 3 }, (_, i) => ({
  path: `alice/${i + 1}`,
  name: ['Down the Rabbit-Hole', 'The Pool of Tears', 'A Caucus-Race'][i],
}));

// The writes each committed transaction holds; a write that was rolled back or
// ran outside any transaction is marked.
const transactions = (log: string[]) => {
  const saves: string[] = [];
  let open: string[] | undefined;
  for (const entry of log) {
    if (entry.includes(' -> ')) continue;
    const statement = entry.slice(entry.indexOf(': ') + 2);
    if (/^begin/i.test(statement)) {
      open = [];
    } else if (/^commit/i.test(statement)) {
      saves.push([...new Set(open)].join(' + '));
      open = undefined;
    } else if (/^rollback/i.test(statement)) {
      saves.push(`rolled back: ${[...new Set(open)].join(' + ')}`);
      open = undefined;
    } else if (/^(insert|update)/i.test(statement)) {
      if (open) open.push(statement);
      else saves.push(`outside: ${statement}`);
    }
  }
  return saves;
};

const resetDatabase = () => {
  mockWorker.jobs = [];
  mockWorker.turns = [];
  mockWorker.failCommit = false;
  setupTestDatabase();
  mockWorker.log = [];
  jest.mocked(showToast).mockClear();
};

// Runs a call to its end. The worker is only slower than JS here, never stuck:
// it runs a statement whenever JS has nothing left to do.
const settle = async (call: Promise<unknown>) => {
  let error: { message: string; cause?: { message: string } } | undefined;
  let done = false;
  const settled = call
    .catch(thrown => {
      error = thrown;
    })
    .finally(() => {
      done = true;
    });
  for (let step = 1; !done || mockWorker.jobs.length; step++) {
    if (step > 1000) {
      throw new Error(`stalled after\n${mockWorker.log.join('\n')}`);
    }
    await new Promise(resolve => setImmediate(resolve));
    if (step % 3 === 0) mockWorker.jobs.shift()?.();
  }
  await settled;
  return error;
};

const novel = (cover: string | undefined) =>
  ({ id: undefined, path: 'alice', name: 'Alice', cover, chapters }) as any;

// Only the chapters of the novel that was opened.
const storedChapters = () =>
  sqlite
    .prepare(
      `SELECT Chapter.path, Chapter.name FROM Chapter
       JOIN Novel ON Novel.id = Chapter.novelId
       WHERE Novel.path = 'alice' AND Novel.pluginId = 'classics'
       ORDER BY Chapter.id`,
    )
    .all();

const firstOpen = async (cover: string | undefined, turns: number[]) => {
  resetDatabase();
  mockWorker.turns = [...turns];
  const error = await settle(
    insertNovelAndChapters('classics', novel(cover)),
  ).catch((stall: Error) => {
    throw new Error(`timing ${turns} ${stall.message}`);
  });
  const row = sqlite.prepare('SELECT cover FROM Novel').get() as
    | { cover: string | null }
    | undefined;
  return {
    outcome: error?.message ?? 'opened',
    stored: storedChapters(),
    storedCover: row?.cover,
    saves: transactions(mockWorker.log),
    log: mockWorker.log,
  };
};

const timings = (depth: number, max: number): number[][] =>
  depth === 0
    ? [[]]
    : timings(depth - 1, max).flatMap(t =>
        Array.from({ length: max + 1 }, (_, n) => [...t, n]),
      );

describe('first open of a novel', () => {
  afterAll(teardownTestDatabase);

  it.each([
    [
      'with a cover',
      'https://example.com/cover.png',
      'file:///mock/novel/storage/classics/1/cover.png',
      ['insert into "Novel"', 'update "Novel" set', 'insert into "Chapter"'],
    ],
    [
      'without a cover',
      undefined,
      null,
      ['insert into "Novel"', 'insert into "Chapter"'],
    ],
  ])(
    '%s stores every chapter, each save in its own transaction, whatever the worker timing',
    async (_, cover, expectedCover, expectedSaves) => {
      const failures: Record<string, string[]> = {};
      let count = 0;
      for (const turns of timings(3, 3)) {
        const { outcome, stored, storedCover, saves, log } = await firstOpen(
          cover,
          turns,
        );
        count++;
        if (
          outcome !== 'opened' ||
          JSON.stringify(stored) !== JSON.stringify(chapters) ||
          storedCover !== expectedCover ||
          saves.join() !== expectedSaves.join()
        ) {
          const problem = `${outcome} | chapters ${JSON.stringify(stored)} | cover ${storedCover} | saves: ${saves.join(', ')}`;
          (failures[problem] ??= []).push(
            `timing ${turns}\n      ${log.join('\n      ')}`,
          );
        }
      }
      const report = Object.entries(failures).map(
        ([problem, timingsSeen]) =>
          `${timingsSeen.length} of ${count} timings: ${problem}\n    first: ${timingsSeen[0]}`,
      );
      expect(report.join('\n')).toBe('');
    },
  );

  // SQLite ends the transaction itself on errors such as a full disk, which a
  // RAISE(ROLLBACK) trigger reproduces.
  const failWith = (event: string) =>
    sqlite.exec(
      `CREATE TRIGGER fail BEFORE ${event} BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END`,
    );

  it('reports a cover that cannot be saved and still stores the chapters', async () => {
    resetDatabase();
    failWith('UPDATE OF cover ON Novel');

    const error = await settle(
      insertNovelAndChapters(
        'classics',
        novel('https://example.com/cover.png'),
      ),
    );

    expect(error).toBeUndefined();
    expect(showToast).toHaveBeenCalledWith('novelScreen.coverDownloadError');
    expect(storedChapters()).toEqual(chapters);
  });

  it.each([
    ['write', () => insertNovelAndChapters('classics', novel(undefined))],
    [
      'writeRaw',
      () =>
        dbManager.writeRaw(async tx => {
          await tx.execute(
            "INSERT INTO Novel (path, pluginId, name) VALUES ('alice', 'classics', 'Alice')",
          );
        }),
    ],
  ])(
    '%s() rejects with the error that made SQLite roll back',
    async (_, call) => {
      resetDatabase();
      failWith('INSERT ON Novel');

      const error = await settle(call());

      expect(error?.cause?.message ?? error?.message).toBe(
        'database or disk is full',
      );
    },
  );

  it('does not announce a library change whose COMMIT fails', async () => {
    resetDatabase();
    await settle(insertNovelAndChapters('classics', novel(undefined)));
    mockWorker.failCommit = true;

    const error = await settle(switchNovelToLibraryQuery('alice', 'classics'));

    expect(error?.message).toBe('database or disk is full');
    expect(showToast).not.toHaveBeenCalled();
  });
});
