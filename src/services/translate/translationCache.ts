import NativeFile from '@modules/native-file';
import type { RestoredNovelMapping } from '@database/types';
import { NOVEL_STORAGE } from '@utils/Storages';
import type { TranslateSettings } from '@hooks/persisted/useTranslateSettings';
import type { ProviderId } from './types';

type Novel = { id: number; pluginId: string };
export type TranslationChapter = {
  novelId: number;
  pluginId: string;
  chapterId: number;
};
export type TranslationKey = TranslationChapter & {
  language: string;
  provider: ProviderId;
};

export const translationKey = (
  novel: Novel,
  chapterId: number,
  settings: Pick<
    TranslateSettings,
    'translateTargetLanguage' | 'translateProvider'
  >,
): TranslationKey => ({
  pluginId: novel.pluginId,
  novelId: novel.id,
  chapterId,
  language: settings.translateTargetLanguage,
  provider: settings.translateProvider ?? 'gtx',
});

const cacheFolder = 'translation_cache';
const root = `${NOVEL_STORAGE}/${cacheFolder}`;
const languagePattern = /^[a-zA-Z]{2,8}(?:[-_][a-zA-Z0-9]{1,8})*$/;
const providers = new Set(['gtx', 'google', 'microsoft', 'deepl']);

function novelPath(novel: Novel, base = root) {
  if (
    !novel.pluginId ||
    /[\\/\0]/.test(novel.pluginId) ||
    ['.', '..'].includes(novel.pluginId) ||
    !Number.isSafeInteger(novel.id)
  ) {
    throw new Error('Invalid translation location');
  }
  return `${base}/v2/${novel.pluginId}/${novel.id}`;
}

function chapterPath(chapter: TranslationChapter) {
  if (!Number.isSafeInteger(chapter.chapterId)) {
    throw new Error('Invalid chapter ID');
  }
  return `${novelPath({ id: chapter.novelId, pluginId: chapter.pluginId })}/${chapter.chapterId}`;
}

export function getTranslationCachePath(key: TranslationKey) {
  if (!languagePattern.test(key.language) || !providers.has(key.provider)) {
    throw new Error('Invalid translation language or provider');
  }
  return `${chapterPath(key)}/${key.language}.${key.provider}.html`;
}

// Older builds did not record a provider. Keep these translations usable
// offline without attributing them to the currently selected service.
function unlabelledPath(key: TranslationChapter, language: string) {
  if (!languagePattern.test(language)) {
    throw new Error('Invalid translation language');
  }
  return `${chapterPath(key)}/${language}.html`;
}

let mutations = Promise.resolve();
let writeId = 0;

function mutate<T>(operation: () => Promise<T>) {
  const result = mutations.then(operation);
  mutations = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// Every saved translation has at least one non-empty translated element.
// Ignore empty placeholders, failed requests that only saved the original,
// and interrupted files that end halfway through their first translation.
function hasTranslation(html: string) {
  const elements =
    /\sclass=["'][^"']*\btranslated-text\b[^"']*["'][^>]*>([^<]*)<\//gi;
  for (const match of html.matchAll(elements)) {
    if (match[1].trim()) return true;
  }
  return false;
}

async function readTranslation(path: string) {
  if (!(await NativeFile.exists(path))) return null;
  const html = await NativeFile.readFile(path);
  if (!hasTranslation(html)) return null;
  return { path, html };
}

// Older builds could save an unchanged source as a translation when one
// paragraph happened to use "translated-text". Keep standalone legacy
// translations available offline unless we can identify a false hit.
async function readProviderTranslation(key: TranslationKey, path: string) {
  const cached = await readTranslation(path);
  if (
    !cached ||
    key.pluginId === 'local' ||
    cached.html.includes('original-text')
  ) {
    return cached;
  }
  const otherText = cached.html
    .replace(
      /<[^>]*\sclass=["'][^"']*\btranslated-text\b[^"']*["'][^>]*>[^<]*<\/[^>]+>/gi,
      '',
    )
    .replace(/<[^>]+>/g, '')
    .trim();
  if (otherText) return null;
  const source = `${NOVEL_STORAGE}/${key.pluginId}/${key.novelId}/${key.chapterId}/index.html`;
  if (await NativeFile.exists(source)) {
    const html = await NativeFile.readFile(source).catch(() => undefined);
    if (html && html.trim() === cached.html.trim()) return null;
  }
  return cached;
}

async function publish(path: string, html: string, verify = false) {
  if (!hasTranslation(html)) throw new Error('No translated chapter text');
  await NativeFile.mkdir(path.slice(0, path.lastIndexOf('/')));
  const temporary = `${path}.${Date.now()}-${++writeId}.part`;
  try {
    await NativeFile.writeFile(temporary, html);
    // Validate migrated copies before they become visible to concurrent readers.
    if (verify && (await NativeFile.readFile(temporary)) !== html) {
      throw new Error('Incomplete translation write');
    }
    await NativeFile.moveFile(temporary, path);
  } catch (error) {
    await NativeFile.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

// A bulk task may continue for hours after saving the reader's next chapter.
// Notify the visible reader when that file is published or cleared.
const listeners = new Set<(chapterId?: number) => void>();

export function observeChapterTranslation(
  chapterId: number,
  refresh: () => void,
) {
  const listener = (id?: number) => {
    if (id === undefined || id === chapterId) refresh();
  };
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const saveTranslationToCache = (key: TranslationKey, html: string) =>
  mutate(async () => {
    const path = getTranslationCachePath(key);
    // A foreground read and a background download can finish together.
    // Keep the first complete file, avoiding an in-place replacement.
    if (await readProviderTranslation(key, path)) return;
    await publish(path, html);
    listeners.forEach(listener => listener(key.chapterId));
  });

// Very old dual translations included style choices in the filename.
// Only index those variants once. Current files always have direct paths.
function parseLegacyName(name: string) {
  const match = /^(\d+)_(.+)\.html$/.exec(name);
  if (!match) return;
  const [language, style] = match[2].split('_dual_');
  if (!languagePattern.test(language) || match[2].includes('_translated_')) {
    return;
  }
  return { id: Number(match[1]), language, styled: style !== undefined };
}

async function indexStyledFiles() {
  const paths = new Map<string, string>();
  if (await NativeFile.exists(root)) {
    for (const file of await NativeFile.readDir(root)) {
      if (file.isDirectory) continue;
      const parsed = parseLegacyName(file.name);
      if (parsed?.styled) {
        paths.set(`${parsed.id}_${parsed.language}`, file.path);
      }
    }
  }
  return paths;
}
let styledFiles: Promise<Map<string, string>> | undefined;

async function legacyTranslationPath(key: TranslationKey) {
  const name = `${key.chapterId}_${key.language}`;
  const flat = `${root}/${name}.html`;
  if (await NativeFile.exists(flat)) return flat;
  const index = (styledFiles ??= indexStyledFiles());
  let styled: string | undefined;
  try {
    styled = (await index).get(name);
  } catch {
    // Retry the index on the next lookup after a transient storage error.
    if (styledFiles === index) styledFiles = undefined;
    return undefined;
  }
  // Migration or a per-novel clear can remove a previously indexed file.
  return styled && (await NativeFile.exists(styled)) ? styled : undefined;
}

// Prefetch only needs an existence hint. Defer reading, validating and
// migrating the actual HTML until the user opens the chapter.
export async function hasTranslationFile(key: TranslationKey) {
  return (
    (await NativeFile.exists(getTranslationCachePath(key))) ||
    (await NativeFile.exists(unlabelledPath(key, key.language))) ||
    !!(await legacyTranslationPath(key))
  );
}

export const findCachedTranslation = async (key: TranslationKey) => {
  let path: string;
  try {
    path = getTranslationCachePath(key);
  } catch {
    // Malformed persisted settings should not prevent opening the original.
    return null;
  }
  const neutral = unlabelledPath(key, key.language);
  for (const candidate of [path, neutral]) {
    const hit = await (
      candidate === path
        ? readProviderTranslation(key, path)
        : readTranslation(candidate)
    ).catch(() => null);
    if (hit) return hit;
  }

  // Migrate only the chapter being used. Serialize with clears and other
  // migrations and re-check inside the lock when concurrent readers miss.
  const legacy = await legacyTranslationPath(key).catch(() => undefined);
  if (!legacy) return null;
  return mutate(async () => {
    const hit = await readTranslation(neutral).catch(() => null);
    if (hit) return hit;
    const old = await readTranslation(legacy);
    if (!old) return null;
    try {
      await publish(neutral, old.html, true);
      const saved = await readTranslation(neutral);
      if (saved?.html !== old.html) return old;
      await NativeFile.unlink(legacy).catch(() => undefined);
      return saved;
    } catch {
      // Storage pressure must never force a network request or lose the old file.
      return old;
    }
  }).catch(() => null);
};

async function removeLegacy(ids: Set<number>) {
  if (!ids.size || !(await NativeFile.exists(root))) return;
  for (const item of await NativeFile.readDir(root)) {
    const match = /^(\d+)_.*\.html(?:\..*\.part)?$/.exec(item.name);
    if (!item.isDirectory && match && ids.has(Number(match[1]))) {
      await NativeFile.unlink(item.path);
    }
  }
}

export const clearChapterTranslationCache = (chapter: TranslationChapter) =>
  mutate(async () => {
    const path = chapterPath(chapter);
    await removeLegacy(new Set([chapter.chapterId]));
    await NativeFile.unlink(path);
    listeners.forEach(listener => listener(chapter.chapterId));
  });

export const clearNovelTranslationCache = (novel: Novel, ids: number[]) =>
  mutate(async () => {
    const path = novelPath(novel);
    await removeLegacy(new Set(ids));
    await NativeFile.unlink(path);
    listeners.forEach(listener => listener());
  });

export const clearTranslationCache = () =>
  mutate(async () => {
    await NativeFile.unlink(root);
    styledFiles = undefined;
    listeners.forEach(listener => listener());
  });

// Restore only chapters the database reconciled by path. Never assume a
// chapter's numeric ID on the old device is its ID on this device.
export async function restoreTranslations(
  stagingPath: string,
  mappings: RestoredNovelMapping[],
) {
  const directory = `${stagingPath}/${cacheFolder}`;
  if (!mappings.length || !(await NativeFile.exists(directory))) return;
  const entries = await NativeFile.readDir(directory);
  const hasScoped = entries.some(
    item => item.isDirectory && item.name === 'v2',
  );
  const flat = new Map<
    number,
    { path: string; language: string; styled: boolean }[]
  >();
  for (const file of entries) {
    if (file.isDirectory) continue;
    const parsed = parseLegacyName(file.name);
    if (!parsed) continue;
    const list = flat.get(parsed.id) ?? [];
    list.push({
      path: file.path,
      language: parsed.language,
      styled: parsed.styled,
    });
    flat.set(parsed.id, list);
  }
  if (!hasScoped && !flat.size) return;

  for (const mapping of mappings) {
    const { pluginId, restoredNovelId: novelId, backupNovelId } = mapping;
    const source = novelPath({ pluginId, id: backupNovelId }, directory);
    const folders = new Set<string>();
    if (hasScoped && (await NativeFile.exists(source))) {
      for (const item of await NativeFile.readDir(source)) {
        if (item.isDirectory) folders.add(item.name);
      }
    }
    for (const {
      backupChapterId,
      restoredChapterId: chapterId,
    } of mapping.chapters) {
      const chapter = { pluginId, novelId, chapterId };
      const restoreFile = async (from: string, to: string) => {
        const cached = await readTranslation(from);
        if (!cached) return;
        const html = cached.html.replaceAll(
          `${NOVEL_STORAGE}/${pluginId}/${backupNovelId}/${backupChapterId}/`,
          `${NOVEL_STORAGE}/${pluginId}/${novelId}/${chapterId}/`,
        );
        await mutate(async () => {
          if (await readTranslation(to)) return;
          await publish(to, html, true);
        });
      };
      if (folders.has(String(backupChapterId))) {
        for (const file of await NativeFile.readDir(
          `${source}/${backupChapterId}`,
        )) {
          if (file.isDirectory || !file.name.endsWith('.html')) continue;
          const [language, provider, ...rest] = file.name
            .slice(0, -5)
            .split('.');
          if (
            rest.length ||
            !languagePattern.test(language) ||
            (provider !== undefined && !providers.has(provider))
          ) {
            continue;
          }
          await restoreFile(file.path, `${chapterPath(chapter)}/${file.name}`);
        }
      }
      const older = flat.get(backupChapterId);
      if (!older) continue;
      // Prefer a normal flat file over a styled variant of the same chapter.
      for (const file of older.sort(
        (a, b) => Number(a.styled) - Number(b.styled),
      )) {
        await restoreFile(file.path, unlabelledPath(chapter, file.language));
      }
    }
  }
}
