/**
 * Runs the C++ that restores novels on Android (modules/native-backup-restore)
 * against a real database and compares it with the JavaScript restore.
 */
import './mockDb';

import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

import { open } from '@op-engineering/op-sqlite';

import type { BackupNovel } from '@database/types';
import {
  getNativeRestorePlan,
  _restoreNovelsAndChapters,
} from '../NovelQueries';
import { getTestDb, setupTestDatabase, teardownTestDatabase } from './setup';

jest.mock('@hooks/persisted/useSettings', () => ({
  getLibraryDefaultCategoryId: () => undefined,
}));

const nativeSources = join(
  __dirname,
  '../../../../modules/native-backup-restore/cpp',
);
const sqliteSources = join(
  dirname(require.resolve('@op-engineering/op-sqlite/package.json')),
  'cpp',
);

const hasCompiler = ['cc', 'c++'].every(
  compiler => spawnSync(compiler, ['--version']).status === 0,
);
// Contributors may have no C++ compiler, but CI must never skip this.
const describeNative = hasCompiler || process.env.CI ? describe : describe.skip;

const chapter = (id: number, values = {}) => ({
  id,
  novelId: 7,
  path: `/chapter/${id}`,
  name: `Chapter ${id}`,
  releaseTime: null,
  readTime: null,
  bookmark: false,
  unread: true,
  isDownloaded: false,
  updatedTime: null,
  chapterNumber: id,
  page: '1',
  progress: null,
  position: id,
  scanlator: null,
  timeSpent: 0,
  ...values,
});

const novel = (path: string, values = {}) => ({
  id: 7,
  path,
  pluginId: 'plugin',
  name: `Novel ${path}`,
  cover: null,
  summary: null,
  author: null,
  artist: null,
  status: 'Ongoing',
  genres: null,
  inLibrary: true,
  isLocal: false,
  totalPages: 1,
  chapters: [chapter(1), chapter(2)],
  ...values,
});

describeNative('restoring novels with the native code', () => {
  let folder: string;
  let cases = 0;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'native-restore-'));
    const sqlite = join(folder, 'sqlite3.o');
    execFileSync('cc', [
      '-w',
      '-c',
      join(sqliteSources, 'sqlite3.c'),
      '-o',
      sqlite,
    ]);
    execFileSync('c++', [
      '-std=c++20',
      `-I${sqliteSources}`,
      ...['JsonReader.cpp', 'NovelRestoreWriter.cpp', 'test/restore.cpp'].map(
        file => join(nativeSources, file),
      ),
      sqlite,
      '-lpthread',
      '-ldl',
      '-lm',
      '-o',
      join(folder, 'restore'),
    ]);
  }, 120_000);

  afterAll(() => {
    teardownTestDatabase();
    rmSync(folder, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const { sqlite } = setupTestDatabase();
    // Restored over by some of the cases.
    await sqlite.execute(
      `INSERT INTO Novel (id, path, pluginId, name, summary, lastReadAt)
       VALUES (40, '/existing', 'plugin', 'Old name', 'Old summary', '2020')`,
    );
    await sqlite.execute(
      `INSERT INTO Chapter (novelId, path, name) VALUES (40, '/old', 'Old')`,
    );
  });

  const readRows = (database: { executeSync: (sql: string) => any }) => ({
    novels: database.executeSync('SELECT * FROM Novel ORDER BY id').rows,
    chapters: database.executeSync('SELECT * FROM Chapter ORDER BY id').rows,
  });

  /** Restores the same files both ways, from the same database. */
  const restoreBothWays = async (files: string[]) => {
    const { sqlite } = getTestDb();
    const name = `case-${++cases}`;
    const database = join(folder, `${name}.db`);
    await sqlite.execute(`VACUUM INTO '${database}'`);
    const plan = join(folder, 'plan.json');
    writeFileSync(plan, JSON.stringify(getNativeRestorePlan()));
    const paths = files.map((text, index) => {
      const path = join(folder, `${name}-${index}.json`);
      writeFileSync(path, text);
      return path;
    });

    const lines = execFileSync(join(folder, 'restore'), [
      database,
      plan,
      ...paths,
    ])
      .toString()
      .trim()
      .split('\n');
    const nativeDatabase = open({ name: `${name}.db`, location: folder });
    const native = readRows(nativeDatabase);
    nativeDatabase.close();

    const novels = files.flatMap(text => {
      try {
        return [JSON.parse(text) as BackupNovel];
      } catch {
        return [];
      }
    });
    await _restoreNovelsAndChapters(novels, { withChapterMappings: true });
    return { lines, native, javascript: readRows(sqlite) };
  };

  it('stores the same rows as the JavaScript restore', async () => {
    const { lines, native, javascript } = await restoreBothWays(
      [
        novel('/plain'),
        novel('/empty', { chapters: [] }),
        novel('/text', {
          name: 'Quote " slash \\ newline \n é 中 😀',
          summary: '',
        }),
        novel('/progress', {
          chapters: [
            chapter(3, { unread: false, readTime: '2024-05-01T10:00:00.000Z' }),
            chapter(1, { bookmark: true, progress: 40, chapterNumber: 1.5 }),
            chapter(2, { isDownloaded: true, updatedTime: '2024-06-01' }),
          ],
        }),
        novel('/existing', { chapters: [chapter(9)] }),
      ].map(value => JSON.stringify(value)),
    );

    expect(lines.every(line => Number(line) > 0)).toBe(true);
    expect(native).toEqual(javascript);
    expect(native.novels).toHaveLength(5);
    expect(native.chapters).toHaveLength(8);
  });

  it('treats fields the backup leaves out like the JavaScript restore', async () => {
    const { native, javascript } = await restoreBothWays([
      JSON.stringify({
        path: '/few',
        pluginId: 'plugin',
        name: 'Few fields',
        chapters: [{ path: '/a', name: 'A' }],
      }),
      JSON.stringify({
        path: '/existing',
        pluginId: 'plugin',
        name: 'New name',
        chapters: [{ path: '/b', name: 'B' }],
      }),
    ]);

    expect(native).toEqual(javascript);
    expect(native.novels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'New name', summary: 'Old summary' }),
        expect.objectContaining({ name: 'Few fields', status: 'Unknown' }),
      ]),
    );
  });

  it('undoes only the novel that fails', async () => {
    const { lines, native, javascript } = await restoreBothWays([
      JSON.stringify(novel('/before')),
      // Its old chapters are deleted before the second chapter fails.
      JSON.stringify(
        novel('/existing', {
          chapters: [chapter(1), chapter(2, { name: null })],
        }),
      ),
      JSON.stringify(novel('/cut')).slice(0, -20),
      JSON.stringify(novel('/after')),
    ]);

    expect(lines).toEqual([
      expect.stringMatching(/^\d+$/),
      'failed',
      'not a novel',
      expect.stringMatching(/^\d+$/),
    ]);
    expect(native).toEqual(javascript);
    expect(native.novels.map(({ name }: { name: string }) => name)).toEqual([
      'Old name',
      'Novel /before',
      'Novel /after',
    ]);
    expect(native.chapters).toContainEqual(
      expect.objectContaining({ novelId: 40, path: '/old' }),
    );
  });
});
