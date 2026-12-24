import type { EpubExportChapter } from '@modules/nitro-epub';
import { getString } from '@i18n/translations';
import {
  chapterFolderPath,
  translatedChapterPath,
} from '@services/translation/storage';
import type { TranslationOrigin } from '@services/translation/types';
import type { ChapterInfo, NovelInfo } from '@database/types';

export type ExportableChapter = Pick<
  ChapterInfo,
  'id' | 'name' | 'chapterNumber' | 'isDownloaded'
>;

/** Which chapters have a saved translation, and how each was made. */
export type SavedTranslations = ReadonlyMap<
  number,
  readonly TranslationOrigin[]
>;

/** What to do with a chapter that has no translation. */
export type MissingTranslationRule = 'keepOriginal' | 'leaveOut';

/** 1-based and inclusive, counting the chapters that can be exported. */
export interface ExportRange {
  start: number;
  end: number;
}

export interface SelectedChapter {
  chapter: ExportableChapter;
  /** Undefined when the original text is used. */
  origin?: TranslationOrigin;
  /**
   * 1-based place within the range. Leaving chapters out does not shift it, so
   * an unnamed chapter keeps the same number whichever rule is chosen.
   */
  position: number;
}

export interface ExportSelection {
  chapters: SelectedChapter[];
  counts: {
    /** Chapters in the range, including any that are left out. */
    total: number;
    translated: number;
    /** Chapters in the range without a translation. */
    missing: number;
    /** The part of `missing` dropped by the `leaveOut` rule. */
    leftOut: number;
    /** The part of `translated` whose original is not downloaded. */
    translationOnly: number;
  };
}

const pickOrigin = (
  origins: readonly TranslationOrigin[] | undefined,
  preferred: TranslationOrigin,
): TranslationOrigin | undefined =>
  origins?.includes(preferred) ? preferred : origins?.[0];

/**
 * Decides which file each chapter of a translated export comes from.
 *
 * A chapter takes part when it is downloaded or has a translation; the range
 * counts exactly those, in the order given.
 */
export const selectExportChapters = ({
  chapters,
  translations,
  preferred,
  missingRule,
  range,
}: {
  chapters: readonly ExportableChapter[];
  translations: SavedTranslations;
  preferred: TranslationOrigin;
  missingRule: MissingTranslationRule;
  range?: ExportRange;
}): ExportSelection => {
  const available = chapters.filter(
    ({ id, isDownloaded }) => isDownloaded || translations.get(id)?.length,
  );
  const inRange = range
    ? available.slice(range.start - 1, range.end)
    : available;

  const all = inRange.map((chapter, index): SelectedChapter => ({
    chapter,
    origin: pickOrigin(translations.get(chapter.id), preferred),
    position: index + 1,
  }));
  const translated = all.filter(({ origin }) => origin);
  const missing = all.length - translated.length;
  const leaveOut = missingRule === 'leaveOut';

  return {
    chapters: leaveOut ? translated : all,
    counts: {
      total: all.length,
      translated: translated.length,
      missing,
      leftOut: leaveOut ? missing : 0,
      translationOnly: translated.filter(({ chapter }) => !chapter.isDownloaded)
        .length,
    },
  };
};

export const toEpubExportChapters = (
  novel: Pick<NovelInfo, 'id' | 'pluginId'>,
  selected: readonly SelectedChapter[],
  {
    includeChapterNumber,
    targetLang,
  }: { includeChapterNumber: boolean; targetLang?: string },
): EpubExportChapter[] =>
  selected.map(({ chapter, origin, position }) => {
    const numberedTitle = getString('novelScreen.chapterChapnum', {
      num: chapter.chapterNumber ?? position,
    });
    const sourceTitle = chapter.name?.trim();
    const location = {
      pluginId: novel.pluginId,
      novelId: novel.id,
      chapterId: chapter.id,
    };

    return {
      title:
        includeChapterNumber && sourceTitle
          ? `${numberedTitle} — ${sourceTitle}`
          : sourceTitle || numberedTitle,
      htmlPath:
        origin && targetLang
          ? translatedChapterPath(location, targetLang, origin)
          : `${chapterFolderPath(location)}/index.html`,
      novelId: novel.id.toString(),
      chapterId: chapter.id.toString(),
    };
  });
