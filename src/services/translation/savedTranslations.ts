import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';

import { translationFileName } from './storage';
import type { TranslationOrigin } from './types';

const ORIGINS: TranslationOrigin[] = ['offline', 'online'];

/**
 * Which chapters of a novel have a saved translation into `targetLang`, and
 * how each was made. One native call covers the whole novel, so the cost does
 * not include a bridge call per chapter. Chapters without one are absent.
 */
export const listSavedTranslations = async (
  pluginId: string,
  novelId: number,
  targetLang: string,
): Promise<Map<number, TranslationOrigin[]>> => {
  const fileNames = ORIGINS.map(origin =>
    translationFileName(targetLang, origin),
  );
  const found = new Set(
    await NativeFile.findInSubdirectories(
      `${NOVEL_STORAGE}/${pluginId}/${novelId}`,
      fileNames,
    ),
  );

  const saved = new Map<number, TranslationOrigin[]>();
  for (const path of found) {
    const folder = path.slice(0, path.indexOf('/'));
    const chapterId = Number(folder);
    if (!Number.isInteger(chapterId) || saved.has(chapterId)) {
      continue;
    }
    saved.set(
      chapterId,
      ORIGINS.filter((_, index) => found.has(`${folder}/${fileNames[index]}`)),
    );
  }
  return saved;
};
