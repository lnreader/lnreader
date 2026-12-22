import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import {
  restoreLegacyFiles,
  restoreNovelFiles,
} from '@services/backup/fileSections';
import {
  clearChapterTranslationCache,
  clearNovelTranslationCache,
  clearTranslationCache,
  findCachedTranslation,
  getTranslationCachePath,
  hasTranslationFile,
  saveTranslationToCache,
  type TranslationKey,
} from '../translationCache';

const root = NOVEL_STORAGE + '/translation_cache';
const key: TranslationKey = {
  pluginId: 'src.a',
  novelId: 21,
  chapterId: 47,
  language: 'ar',
  provider: 'gtx',
};
const novel = { id: 21, pluginId: 'src.a' };
const html =
  '<p class="original-text">Book</p><p dir="auto" class="translated-text">كتاب</p>';
const flat = root + '/47_ar.html';
const migrated = root + '/v2/src.a/21/47/ar.html';
const target = getTranslationCachePath(key);
const files = new Map<string, string>();
const mappings = [
  {
    pluginId: 'src.a',
    backupNovelId: 3,
    restoredNovelId: 21,
    chapters: [{ backupChapterId: 5, restoredChapterId: 47 }],
  },
];

// A directory exists only when it has at least one descendant.
const exists = (p: string) =>
  files.has(p) || Array.from(files.keys()).some(f => f.startsWith(p + '/'));
beforeEach(async () => {
  jest.clearAllMocks();
  files.clear();
  jest.mocked(NativeFile.exists).mockImplementation(async p => exists(p));
  jest.mocked(NativeFile.mkdir).mockResolvedValue(undefined);
  jest.mocked(NativeFile.readFile).mockImplementation(async p => {
    const data = files.get(p);
    if (data === undefined) throw new Error('Not found');
    return data;
  });
  jest.mocked(NativeFile.writeFile).mockImplementation(async (p, data) => {
    files.set(p, data);
  });
  jest.mocked(NativeFile.moveFile).mockImplementation(async (from, to) => {
    const data = files.get(from);
    if (data === undefined) throw new Error('Not found');
    files.set(to, data);
    files.delete(from);
  });
  jest.mocked(NativeFile.unlink).mockImplementation(async p => {
    for (const name of files.keys()) {
      if (name === p || name.startsWith(p + '/')) files.delete(name);
    }
  });
  jest.mocked(NativeFile.readDir).mockImplementation(async p => {
    const names = new Set<string>();
    for (const f of files.keys()) {
      if (f.startsWith(p + '/')) names.add(f.slice(p.length + 1).split('/')[0]);
    }
    return Array.from(names, name => ({
      name,
      path: p + '/' + name,
      isDirectory: !files.has(p + '/' + name),
    }));
  });
  await clearTranslationCache();
  jest.clearAllMocks();
});

it('isolates providers, languages, novels and plugins, independent of styling', async () => {
  await saveTranslationToCache(key, html);
  expect(await findCachedTranslation(key)).toEqual({ path: target, html });
  for (const different of [
    { provider: 'deepl' as const },
    { language: 'fr' },
    { novelId: 22 },
    { pluginId: 'src.b' },
    { chapterId: 48 },
  ]) {
    expect(await findCachedTranslation({ ...key, ...different })).toBeNull();
  }
  expect(files.size).toBe(1);
});

it('migrates a legacy chapter exactly once under simultaneous reader and download access', async () => {
  files.set(flat, html);
  files.set(root + '/48_ar.html', html);
  const hits = await Promise.all([
    findCachedTranslation(key),
    findCachedTranslation(key),
  ]);
  expect(hits).toEqual(Array(2).fill({ path: migrated, html }));
  expect(NativeFile.moveFile).toHaveBeenCalledTimes(1);
  expect(files.has(flat)).toBe(false);
  expect(files.has(root + '/48_ar.html')).toBe(true);
  expect(
    (await findCachedTranslation({ ...key, provider: 'google' }))?.html,
  ).toBe(html);
});

it('finds the older dual layout once without rescanning a library for every miss', async () => {
  files.set(root + '/47_ar_dual_ffffff_true_false_origin.html', html);
  files.set(
    root + '/48_ar_translated_ffffff_true_false_origin.html',
    '<p>Only translated</p>',
  );
  expect(await findCachedTranslation(key)).toEqual({ path: migrated, html });
  for (const id of [48, 49, 50]) {
    expect(await findCachedTranslation({ ...key, chapterId: id })).toBeNull();
  }
  expect(NativeFile.readDir).toHaveBeenCalledTimes(1);
});

it('recognizes older translations during prefetch without reading or migrating them', async () => {
  const legacy = root + '/47_ar_dual_ffffff_true_false_origin.html';
  files.set(legacy, html);
  expect(await hasTranslationFile(key)).toBe(true);
  expect(NativeFile.readFile).not.toHaveBeenCalled();
  expect(NativeFile.moveFile).not.toHaveBeenCalled();
  await clearChapterTranslationCache(key);
  expect(await hasTranslationFile(key)).toBe(false);
});

it('can reopen legacy dual translations after a temporary directory read failure', async () => {
  const legacy = root + '/47_ar_dual_ffffff_true_false_origin.html';
  files.set(legacy, html);
  jest
    .mocked(NativeFile.readDir)
    .mockRejectedValueOnce(new Error('Storage busy'));
  expect(await findCachedTranslation(key)).toBeNull();
  expect(files.get(legacy)).toBe(html);

  expect(await findCachedTranslation(key)).toEqual({ path: migrated, html });
  expect(NativeFile.readDir).toHaveBeenCalledTimes(2);
});

it('returns the original legacy path on disk failure, removes the temporary file and retries later', async () => {
  files.set(flat, html);
  jest
    .mocked(NativeFile.moveFile)
    .mockRejectedValueOnce(new Error('Disk full'));
  expect(await findCachedTranslation(key)).toEqual({ path: flat, html });
  expect([...files.keys()]).toEqual([flat]);
  expect(await findCachedTranslation(key)).toEqual({ path: migrated, html });
});

it('never deletes the old copy if reading the migration back reveals a short write', async () => {
  files.set(flat, html);
  jest.mocked(NativeFile.writeFile).mockImplementationOnce(async p => {
    files.set(p, 'partial');
  });
  expect(await findCachedTranslation(key)).toEqual({ path: flat, html });
  expect(files.get(flat)).toBe(html);
  expect(await findCachedTranslation(key)).toEqual({ path: migrated, html });
});

it('rejects empty, original-only, and unfinished entries', async () => {
  files.set(target, '');
  files.set(flat, '<p>Original</p>');
  files.set(migrated + '.123.part', html);
  expect(await findCachedTranslation(key)).toBeNull();
});

it('clears one chapter, a whole novel across pages, or all translations without touching originals', async () => {
  const otherNovel = root + '/v2/src.a/210/470/ar.gtx.html';
  const otherLegacy = root + '/470_ar.html';
  const original = NOVEL_STORAGE + '/src.a/21/47/index.html';
  const otherPage = root + '/v2/src.a/21/505/fr.deepl.html';
  for (const path of [
    target,
    migrated,
    flat,
    root + '/47_fr.html',
    root + '/505_fr.html',
    otherPage,
    otherNovel,
    otherLegacy,
    original,
  ]) {
    files.set(path, html);
  }
  await clearChapterTranslationCache(key);
  expect(
    files.has(target) ||
      files.has(migrated) ||
      files.has(flat) ||
      files.has(root + '/47_fr.html'),
  ).toBe(false);
  expect(files.has(otherPage)).toBe(true);
  await clearNovelTranslationCache(novel, [47, 505]);
  expect([...files.keys()].sort()).toEqual(
    [otherNovel, otherLegacy, original].sort(),
  );
  await clearTranslationCache();
  expect([...files.keys()]).toEqual([original]);
});

it('reports a failed clear and allows the next mutation', async () => {
  files.set(target, html);
  jest.mocked(NativeFile.unlink).mockRejectedValueOnce(new Error('Read-only'));
  await expect(clearChapterTranslationCache(key)).rejects.toThrow('Read-only');
  await clearChapterTranslationCache(key);
  expect(files.has(target)).toBe(false);
});

it('keeps filenames within the cache directory', async () => {
  for (const change of [
    { language: '../../x' },
    { pluginId: '..' },
    { pluginId: 'source/other' },
    { chapterId: NaN },
  ]) {
    await expect(
      saveTranslationToCache({ ...key, ...change }, html),
    ).rejects.toThrow();
  }
  expect(NativeFile.writeFile).not.toHaveBeenCalled();
});

it('remaps scoped backup entries, skips unmapped chapters and temporary files, and fixes image paths', async () => {
  const folder = '/staging/translation_cache/v2/src.a/3/5';
  files.set(
    folder + '/ar.gtx.html',
    html + '<img src="file://' + NOVEL_STORAGE + '/src.a/3/5/0.png">',
  );
  files.set(folder + '/fr.deepl.html', html);
  files.set(folder + '/ar.html.123.part', html);
  files.set(folder + '/unexpected.dat', html);
  files.set('/staging/translation_cache/v2/src.a/3/99/ar.gtx.html', html);
  await restoreNovelFiles('/staging', mappings);
  expect(files.get(target)).toContain('/src.a/21/47/0.png');
  expect(files.has(root + '/v2/src.a/21/47/fr.deepl.html')).toBe(true);
  expect(files.size).toBe(2);
});

it('restores older archives even without an original novel folder and preserves newer local entries', async () => {
  files.set('/old/Novels/translation_cache/5_ar.html', html);
  files.set(
    '/old/Novels/translation_cache/5_fr_dual_fff_false_false_right.html',
    html,
  );
  files.set('/old/Novels/translation_cache/999_ar.html', html);
  files.set(target, html + 'newer');
  await restoreLegacyFiles('/old', mappings);
  expect((await findCachedTranslation(key))?.html).toBe(html + 'newer');
  expect(files.get(migrated)).toBe(html);
  expect(files.get(root + '/v2/src.a/21/47/fr.html')).toBe(html);
  expect(files.size).toBe(3);
});

it('does not overwrite a complete file if two writers finish together', async () => {
  await Promise.all([
    saveTranslationToCache(key, html),
    saveTranslationToCache(key, html + 'second'),
  ]);
  expect(NativeFile.moveFile).toHaveBeenCalledTimes(1);
  expect(files.get(target)).toBe(html);
});

it.each([
  '<p class="translated-text">   </p>',
  '<p class="translated-text">half',
  '<p>untranslated</p>',
])('does not publish a broken translation: %s', async text => {
  await expect(saveTranslationToCache(key, text)).rejects.toThrow();
  expect(files.size).toBe(0);
});

it('keeps the staged backup available after a failed copy so it can be retried', async () => {
  const backup = '/staging/translation_cache/5_ar.html';
  files.set(backup, html);
  jest
    .mocked(NativeFile.writeFile)
    .mockRejectedValueOnce(new Error('Disk full'));
  await expect(restoreNovelFiles('/staging', mappings)).rejects.toThrow(
    'Disk full',
  );
  expect([...files.keys()]).toEqual([backup]);
  await restoreNovelFiles('/staging', mappings);
  expect(files.get(migrated)).toBe(html);
});

it('repairs a previous false cache hit without overwriting the downloaded original', async () => {
  const source = NOVEL_STORAGE + '/src.a/21/47/index.html';
  const original = '<p class="translated-text">First</p><p>Second</p>';
  files.set(target, original);
  expect(await findCachedTranslation(key)).toBeNull();
  files.set(source, '<p class="translated-text">Only one</p>');
  files.set(target, files.get(source)!);
  expect(await findCachedTranslation(key)).toBeNull();
  await saveTranslationToCache(key, html);
  expect((await findCachedTranslation(key))?.html).toBe(html);
  expect(files.get(source)).toBe('<p class="translated-text">Only one</p>');
});
