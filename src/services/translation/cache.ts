import NativeFile from '@modules/native-file';
import { ROOT_STORAGE } from '@utils/Storages';

export const TRANSLATION_STORAGE = ROOT_STORAGE + '/Translations';

interface CacheFile {
  version: 1;
  sourceHash: string;
  language: string;
  translations: string[];
}

export interface CacheKey {
  novelId: number;
  chapterId: number;
  language: string;
}

const safeLanguage = (language: string) =>
  language.replace(/[^A-Za-z0-9-]/g, '_');

const novelDir = (novelId: number) => `${TRANSLATION_STORAGE}/${novelId}`;

const chapterPath = ({ novelId, chapterId, language }: CacheKey) =>
  `${novelDir(novelId)}/${chapterId}.${safeLanguage(language)}.json`;

/** FNV-1a. Detects when the original chapter changed after it was translated. */
export const hashString = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
};

/**
 * Translations live in their own files, apart from the original chapter HTML,
 * so the original is never modified and switching between translated,
 * bilingual and original needs no new request.
 */
export const readTranslations = async (
  key: CacheKey,
  sourceHash: string,
  expectedCount: number,
): Promise<string[] | null> => {
  const path = chapterPath(key);
  try {
    if (!(await NativeFile.exists(path))) {
      return null;
    }
    const file = JSON.parse(await NativeFile.readFile(path)) as CacheFile;
    if (
      file.version !== 1 ||
      file.sourceHash !== sourceHash ||
      !Array.isArray(file.translations) ||
      file.translations.length !== expectedCount
    ) {
      return null;
    }
    return file.translations;
  } catch {
    return null;
  }
};

export const writeTranslations = async (
  key: CacheKey,
  sourceHash: string,
  translations: string[],
): Promise<void> => {
  const path = chapterPath(key);
  const temporaryPath = path + '.tmp';
  const file: CacheFile = {
    version: 1,
    sourceHash,
    language: key.language,
    translations,
  };
  await NativeFile.mkdir(novelDir(key.novelId));
  await NativeFile.writeFile(temporaryPath, JSON.stringify(file));
  if (await NativeFile.exists(path)) {
    await NativeFile.unlink(path);
  }
  await NativeFile.moveFile(temporaryPath, path);
};

export const hasTranslation = async (key: CacheKey): Promise<boolean> =>
  NativeFile.exists(chapterPath(key));

export const deleteTranslation = async (key: CacheKey): Promise<void> => {
  const path = chapterPath(key);
  if (await NativeFile.exists(path)) {
    await NativeFile.unlink(path);
  }
};

export const deleteNovelTranslations = async (
  novelId: number,
): Promise<void> => {
  const path = novelDir(novelId);
  if (await NativeFile.exists(path)) {
    await NativeFile.unlink(path);
  }
};

export const clearAllTranslations = async (): Promise<void> => {
  if (await NativeFile.exists(TRANSLATION_STORAGE)) {
    await NativeFile.unlink(TRANSLATION_STORAGE);
  }
};
