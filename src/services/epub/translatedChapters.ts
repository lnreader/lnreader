import { findCachedTranslation } from '@services/translate/translationCache';
import { restoreChapterImages } from '@services/translate/chapterImages';
import {
  sanitizeTranslationHtml,
  translationAttributes,
} from '@utils/chapterHtml';
import { load } from 'cheerio';
import NativeFile from '@modules/native-file';
import type { EpubExportData } from '@services/backgroundTasks/contracts';

// Resolve paths in the worker after queueing. Keep only one chapter of
// translation HTML in memory and never contact a translation provider.
export async function resolveExportChapters(
  { chapters, translation, metadata }: EpubExportData,
  folder: string,
  onPreparing: (completed: number) => void,
) {
  if (!translation) return { chapters, metadata };
  const target = translationAttributes(translation.language);
  const result: EpubExportData['chapters'] = [];
  let hasTranslations = false;
  for (const chapter of chapters) {
    onPreparing(result.length);
    const cached = await findCachedTranslation({
      ...translation,
      novelId: Number(chapter.novelId),
      chapterId: Number(chapter.chapterId),
    });
    if (!cached) {
      result.push(chapter);
      continue;
    }
    const $ = load(sanitizeTranslationHtml(cached.html));
    const translated = $('.translated-text');
    if (!translated.text().trim()) {
      result.push(chapter);
      continue;
    }
    translated.attr({ ...target, 'xml:lang': target.lang });
    await restoreChapterImages(
      $,
      chapter.htmlPath,
      translation.pluginId === 'local',
      true,
    );
    if (translation.mode === 'translated') {
      $('.original-text').remove();
    } else if (metadata.language && metadata.language !== 'und') {
      const original = translationAttributes(metadata.language);
      $('.original-text:not([lang])').attr({
        lang: original.lang,
        'xml:lang': original.lang,
      });
      $('.original-text:not([dir])').attr('dir', original.dir);
    }
    // Native export needs file paths. Never edit the user's cached dual copy.
    if (!hasTranslations) await NativeFile.mkdir(folder);
    hasTranslations = true;
    const htmlPath = `${folder}/${result.length}.html`;
    await NativeFile.writeFile(htmlPath, $.xml($('body').contents()));
    result.push({ ...chapter, htmlPath });
  }
  return {
    chapters: result,
    metadata: hasTranslations
      ? { ...metadata, language: target.lang }
      : metadata,
  };
}
