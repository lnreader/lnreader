import type { NovelInfo } from '@database/types';
import type { NovelItem } from '@plugins/types';

import {
  buildMigrationTasks,
  findTitleMatch,
  isDestinationTaken,
  type MassMigrationRow,
  normalizeNovelTitle,
  proposeDestinations,
  runSequentially,
} from '../massMigration';

const item = (name: string, path = `/${name}`): NovelItem => ({
  id: undefined,
  name,
  path,
});

const source = (id: number, name: string): NovelInfo => ({
  id,
  name,
  path: `/source/${id}`,
  pluginId: 'source',
});

const matchedRow = (id: number, destination: NovelItem): MassMigrationRow => ({
  novel: source(id, destination.name),
  search: {
    state: 'done',
    candidates: [destination],
    match: { kind: 'matched', novel: destination },
  },
});

describe('normalizeNovelTitle', () => {
  it.each([
    [
      'Re:Zero - Starting Life in Another World',
      'Re: Zero – Starting life in another world!',
    ],
    ['Lord of the Mysteries', '  lord   of the MYSTERIES '],
    ['Shadow Slave', 'Shadow Slave (Web Novel)'],
    ['Overlord', 'Overlord [LN]'],
    ['Solo Leveling', 'Solo Leveling - Light Novel'],
    ['Omniscient Reader', 'Omniscient Reader (WN) [Official]'],
    ['Ｆｕｌｌ Ｗｉｄｔｈ', 'Full Width'],
  ])('treats %j and %j as the same title', (a, b) => {
    expect(normalizeNovelTitle(a)).toBe(normalizeNovelTitle(b));
  });

  it.each([
    ['Shadow Slave', 'Shadow Slaves'],
    ['Overlord (Arc 2)', 'Overlord'],
    ['Lord of the Mysteries 2', 'Lord of the Mysteries'],
  ])('keeps %j and %j apart', (a, b) => {
    expect(normalizeNovelTitle(a)).not.toBe(normalizeNovelTitle(b));
  });

  it('keeps non-Latin titles intact', () => {
    expect(normalizeNovelTitle('転生したらスライムだった件')).toBe(
      '転生したらスライムだった件',
    );
    expect(normalizeNovelTitle('전지적 독자 시점!')).toBe('전지적 독자 시점');
  });

  it('does not reduce a title made of punctuation to an empty string', () => {
    expect(normalizeNovelTitle('???')).toBe('???');
    expect(normalizeNovelTitle('!!!')).not.toBe(normalizeNovelTitle('???'));
  });
});

describe('findTitleMatch', () => {
  it('matches the one candidate with the same normalized title', () => {
    const match = item('Shadow Slave (Web Novel)');
    expect(
      findTitleMatch('Shadow Slave', [item('Shadow Slaves'), match]),
    ).toEqual({ kind: 'matched', novel: match });
  });

  it('reports several equal titles as ambiguous', () => {
    const first = item('Overlord', '/a');
    const second = item('Overlord (LN)', '/b');
    expect(findTitleMatch('Overlord', [first, second])).toEqual({
      kind: 'ambiguous',
      novels: [first, second],
    });
  });

  it('counts a repeated search result once', () => {
    const match = item('Overlord', '/a');
    expect(findTitleMatch('Overlord', [match, { ...match }])).toEqual({
      kind: 'matched',
      novel: match,
    });
  });

  it('reports no match when no title is equal', () => {
    expect(findTitleMatch('Overlord', [item('Overlord 2')])).toEqual({
      kind: 'none',
    });
  });
});

describe('proposeDestinations', () => {
  it('preselects only unique matches that are not in the library', () => {
    const unique = item('Unique');
    const inLibrary = item('In Library');
    const shared = item('Shared');
    const ambiguous = item('Ambiguous');
    const rows: MassMigrationRow[] = [
      matchedRow(1, unique),
      matchedRow(2, inLibrary),
      matchedRow(3, shared),
      matchedRow(4, shared),
      {
        novel: source(5, 'Ambiguous'),
        search: {
          state: 'done',
          candidates: [ambiguous, ambiguous],
          match: { kind: 'ambiguous', novels: [ambiguous, ambiguous] },
        },
      },
      { novel: source(6, 'Failed'), search: { state: 'failed', error: 'x' } },
    ];

    const proposed = proposeDestinations(rows, path => path === inLibrary.path);

    expect(proposed.map(row => row.destination)).toEqual([
      unique,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('isDestinationTaken', () => {
  it('flags a destination another novel already uses', () => {
    const destination = item('Taken');
    const rows = [{ ...matchedRow(1, destination), destination }];
    expect(isDestinationTaken(rows, 2, destination.path)).toBe(true);
    expect(isDestinationTaken(rows, 1, destination.path)).toBe(false);
  });
});

describe('buildMigrationTasks', () => {
  it('queues one migration per confirmed novel and skips the rest', () => {
    const destination = item('Kept');
    const options = {
      cover: 'destination' as const,
      metadata: 'current' as const,
      redownloadChapters: false,
    };
    const confirmed = { ...matchedRow(1, destination), destination };
    const skipped = matchedRow(2, item('Skipped'));

    expect(
      buildMigrationTasks('target', [confirmed, skipped], options),
    ).toEqual([
      {
        name: 'MIGRATE_NOVEL',
        data: {
          pluginId: 'target',
          fromNovel: confirmed.novel,
          toNovelPath: destination.path,
          options,
        },
      },
    ]);
  });
});

describe('runSequentially', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs one item at a time with a pause between them', async () => {
    const started: number[] = [];
    let finish: () => void = () => undefined;
    const run = runSequentially(
      [1, 2],
      value =>
        new Promise<void>(resolve => {
          started.push(value);
          finish = resolve;
        }),
      { delayMs: 1000, shouldStop: () => false },
    );

    await Promise.resolve();
    expect(started).toEqual([1]);
    finish();
    await jest.advanceTimersByTimeAsync(999);
    expect(started).toEqual([1]);
    await jest.advanceTimersByTimeAsync(1);
    expect(started).toEqual([1, 2]);
    finish();
    await run;
  });

  it('keeps going after a failure and stops when asked', async () => {
    const seen: number[] = [];
    let stop = false;
    const run = runSequentially(
      [1, 2, 3],
      async value => {
        seen.push(value);
        if (value === 1) throw new Error('search failed');
        stop = true;
      },
      { delayMs: 10, shouldStop: () => stop },
    );
    await jest.runAllTimersAsync();
    await run;
    expect(seen).toEqual([1, 2]);
  });
});
