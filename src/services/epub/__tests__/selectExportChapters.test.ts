import type { TranslationOrigin } from '@services/translation/types';

import {
  selectExportChapters,
  toEpubExportChapters,
  type ExportableChapter,
  type MissingTranslationRule,
} from '../selectExportChapters';

jest.mock('@utils/Storages', () => ({ NOVEL_STORAGE: '/novels' }));
jest.mock('@i18n/translations', () => ({
  getString: (_key: string, { num }: { num: number }) => `Chapter ${num}`,
}));

const chapter = (
  id: number,
  overrides: Partial<ExportableChapter> = {},
): ExportableChapter => ({
  id,
  name: `Ch ${id}`,
  chapterNumber: null,
  isDownloaded: true,
  ...overrides,
});

const select = (
  chapters: ExportableChapter[],
  saved: Record<number, TranslationOrigin[]>,
  options: {
    preferred?: TranslationOrigin;
    missingRule?: MissingTranslationRule;
    range?: { start: number; end: number };
  } = {},
) => {
  const { chapters: selected, counts } = selectExportChapters({
    chapters,
    translations: new Map(
      Object.entries(saved).map(([id, origins]) => [Number(id), origins]),
    ),
    preferred: 'online',
    missingRule: 'keepOriginal',
    ...options,
  });
  return {
    counts,
    picked: selected.map(
      item => `${item.chapter.id}:${item.origin ?? 'original'}`,
    ),
  };
};

const three = [chapter(1), chapter(2), chapter(3)];

describe('selectExportChapters', () => {
  it('reports that nothing is translated', () => {
    expect(select(three, {})).toEqual({
      picked: ['1:original', '2:original', '3:original'],
      counts: {
        total: 3,
        translated: 0,
        missing: 3,
        leftOut: 0,
        translationOnly: 0,
      },
    });
  });

  it('uses the translation everywhere when every chapter has one', () => {
    const { picked, counts } = select(three, {
      1: ['online'],
      2: ['online'],
      3: ['online'],
    });

    expect(picked).toEqual(['1:online', '2:online', '3:online']);
    expect(counts).toMatchObject({ total: 3, translated: 3, missing: 0 });
  });

  it('keeps the original where a translation is missing', () => {
    const { picked, counts } = select(three, { 2: ['offline'] });

    expect(picked).toEqual(['1:original', '2:offline', '3:original']);
    expect(counts).toMatchObject({ translated: 1, missing: 2, leftOut: 0 });
  });

  it('leaves out chapters without a translation on request', () => {
    const { picked, counts } = select(
      three,
      { 2: ['online'] },
      { missingRule: 'leaveOut' },
    );

    expect(picked).toEqual(['2:online']);
    expect(counts).toMatchObject({ total: 3, translated: 1, leftOut: 2 });
  });

  it('returns no chapters when all of them are left out', () => {
    const { picked, counts } = select(three, {}, { missingRule: 'leaveOut' });

    expect(picked).toEqual([]);
    expect(counts).toMatchObject({ total: 3, translated: 0, leftOut: 3 });
  });

  it.each(['offline', 'online'] as const)(
    'prefers the %s translation and falls back to the other kind',
    preferred => {
      const { picked } = select(
        three,
        { 1: ['offline', 'online'], 2: ['offline'], 3: ['online'] },
        { preferred },
      );

      expect(picked).toEqual([`1:${preferred}`, '2:offline', '3:online']);
    },
  );

  it('includes translated chapters that are not downloaded, in order', () => {
    const { picked, counts } = select(
      [
        chapter(1),
        chapter(2, { isDownloaded: false }),
        chapter(3, { isDownloaded: false }),
        chapter(4),
      ],
      { 2: ['online'], 4: ['online'] },
    );

    expect(picked).toEqual(['1:original', '2:online', '4:online']);
    expect(counts).toMatchObject({
      total: 3,
      translated: 2,
      translationOnly: 1,
    });
  });

  it('applies the range before dropping chapters', () => {
    const { picked, counts } = select(
      [...three, chapter(4)],
      { 1: ['online'], 3: ['online'] },
      { missingRule: 'leaveOut', range: { start: 2, end: 3 } },
    );

    expect(picked).toEqual(['3:online']);
    expect(counts).toMatchObject({ total: 2, translated: 1, leftOut: 1 });
  });
});

describe('toEpubExportChapters', () => {
  const novel = { id: 7, pluginId: 'plug' };
  const { chapters } = selectExportChapters({
    chapters: [
      chapter(1),
      chapter(2),
      chapter(3, { name: '' }),
      chapter(4, { chapterNumber: 9 }),
    ],
    translations: new Map<number, TranslationOrigin[]>([
      [2, ['offline']],
      [3, ['online']],
      [4, ['online']],
    ]),
    preferred: 'online',
    missingRule: 'leaveOut',
  });

  it('points at the file of the chosen kind', () => {
    const paths = toEpubExportChapters(novel, chapters, {
      includeChapterNumber: false,
      targetLang: 'fr',
    }).map(({ htmlPath }) => htmlPath);

    expect(paths).toEqual([
      '/novels/plug/7/2/index.fr.offline.html',
      '/novels/plug/7/3/index.fr.html',
      '/novels/plug/7/4/index.fr.html',
    ]);
  });

  it('does not renumber chapters when others are left out', () => {
    const titles = toEpubExportChapters(novel, chapters, {
      includeChapterNumber: true,
      targetLang: 'fr',
    }).map(({ title }) => title);

    expect(titles).toEqual([
      'Chapter 2 — Ch 2',
      'Chapter 3',
      'Chapter 9 — Ch 4',
    ]);
  });

  it('points at the downloaded file for the original text', () => {
    expect(
      toEpubExportChapters(novel, [{ chapter: chapter(1), position: 1 }], {
        includeChapterNumber: false,
      }),
    ).toEqual([
      {
        title: 'Ch 1',
        htmlPath: '/novels/plug/7/1/index.html',
        novelId: '7',
        chapterId: '1',
      },
    ]);
  });
});
