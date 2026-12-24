import type { ChapterInfo, NovelInfo } from '@database/types';
import { getNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { getTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { providerOrigin, readSavedTranslation } from '@services/translation';

/**
 * The chapter's saved translation, for when its original can't be loaded. A
 * chapter can be translated without being downloaded, and its translation has
 * to stay readable without a connection.
 */
export const loadSavedTranslation = async (
  novel: NovelInfo,
  chapter: ChapterInfo,
): Promise<string | undefined> => {
  const { enabled, config, targetLang } = getTranslationSettings();
  if (!enabled) {
    return undefined;
  }
  return readSavedTranslation(
    {
      pluginId: novel.pluginId,
      novelId: chapter.novelId,
      chapterId: chapter.id,
    },
    getNovelTranslationSettings(novel.id).targetLang ?? targetLang,
    providerOrigin(config.provider),
  );
};
