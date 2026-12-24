import { getDownloadedOrTranslatedChapters } from '@database/queries/ChapterQueries';
import type { NovelInfo } from '@database/types';
import { listSavedTranslations } from '@services/translation';

import type {
  ExportableChapter,
  SavedTranslations,
} from './selectExportChapters';

export interface TranslatedExportSource {
  /** Every chapter a translated export can draw on, in reading order. */
  chapters: ExportableChapter[];
  translations: SavedTranslations;
  hasTranslations: boolean;
  /** Some chapter has an offline and an online translation to choose from. */
  hasBothOrigins: boolean;
}

export const loadTranslatedExport = async (
  novel: Pick<NovelInfo, 'id' | 'pluginId'>,
  targetLang: string,
): Promise<TranslatedExportSource> => {
  const translations = await listSavedTranslations(
    novel.pluginId,
    novel.id,
    targetLang,
  );
  const chapters = translations.size
    ? await getDownloadedOrTranslatedChapters(novel.id, [
        ...translations.keys(),
      ])
    : [];
  // Folders can outlive their chapter in the database, so only translations
  // that belong to a known chapter count.
  const kinds = chapters.map(({ id }) => translations.get(id)?.length ?? 0);

  return {
    chapters,
    translations,
    hasTranslations: kinds.some(count => count > 0),
    hasBothOrigins: kinds.some(count => count > 1),
  };
};
