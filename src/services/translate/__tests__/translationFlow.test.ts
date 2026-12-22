import NativeFile from '@modules/native-file';
import { dbManager } from '@database/db';
import NativeBackgroundTasks from '@modules/native-background-tasks';
import { OfflineError } from '@services/backgroundTasks/connectivity';
import {
  initialTranslateSettings,
  TRANSLATE_SETTINGS,
} from '@hooks/persisted/useTranslateSettings';
import * as SecureStore from 'expo-secure-store';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import { translateHtml } from '@utils/translate';
import { getTranslationCachePath, translationKey } from '../translationCache';
import type {
  BackgroundTaskMetadata,
  TaskProgressUpdater,
} from '@services/backgroundTasks/contracts';
import { downloadChapters } from '@services/download/downloadChapter';
import { fetchChapter } from '@services/plugin/fetch';
import { translateNovel } from '../translateNovel';
import { GtxCooldownError, gtxQueue } from '../providers/gtxQueue';
import { translateForStorage } from '../translateForStorage';

const mockInternet = jest.mocked(NativeBackgroundTasks.isInternetAvailable!);
const mockSource = jest.fn();
const mockLookup = jest.fn();
const mockNovel = jest.fn();
jest.mock('@plugins/pluginManager', () => ({
  getPlugin: (id: string) =>
    id === 'local' ? undefined : { id: 'source', parseChapter: mockSource },
}));
jest.mock('@database/queries/ChapterQueries', () => ({
  getChapter: (id: number) => mockLookup(id),
}));
jest.mock('@database/queries/NovelQueries', () => ({
  getNovelById: () => mockNovel(),
}));
jest.mock('@database/db', () => ({ dbManager: { write: jest.fn() } }));
jest.mock('@hooks/persisted/useSettings', () => ({
  getChapterDownloadCooldownMs: () => 0,
}));
jest.mock('@plugins/helpers/fetch', () => ({ downloadFile: jest.fn() }));
jest.mock('@utils/mmkv/mmkv', () => ({
  getMMKVObject: jest.fn(),
  setMMKVObject: jest.fn(),
}));

const settings = {
  ...initialTranslateSettings,
  translateEnabled: true,
  translateTargetLanguage: 'ar',
};
const reply = (text: string, status = 200, wait?: string) =>
  ({
    ok: status === 200,
    status,
    headers: { get: () => wait ?? null },
    json: async () => [[[text]], null, 'en'],
  }) as unknown as Response;
const context = { postWarning: jest.fn(), updateCheckpoint: jest.fn() };
const novel = { novelName: 'Book', novelId: 1 };
let time = Date.UTC(2026, 0, 1);
let network: jest.SpiedFunction<typeof fetch>;
let files: Map<string, string>;
const keyFor = (id: number) =>
  translationKey({ id: 1, pluginId: 'source' }, id, settings);
const cachePath = (id: number) => getTranslationCachePath(keyFor(id));
const cachedHtml =
  '<p class="original-text">Hello</p><p class="translated-text">مرحبا</p>';
const progress: BackgroundTaskMetadata[] = [];
const update: TaskProgressUpdater = transform => {
  progress.push(
    transform(
      progress.at(-1) ?? {
        name: 'test',
        isRunning: true,
        progress: 0,
        progressText: '',
      },
    ),
  );
};
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.clearAllMocks();
  mockNovel.mockReturnValue({ id: 1, pluginId: 'source' });
  mockInternet.mockResolvedValue(true);
  jest.useFakeTimers({ now: time });
  time += 86_400_000;
  network = jest
    .spyOn(global, 'fetch')
    .mockReset()
    .mockResolvedValue(reply('مرحبا'));
  files = new Map();
  progress.length = 0;
  jest
    .mocked(getMMKVObject)
    .mockImplementation(key =>
      key === TRANSLATE_SETTINGS ? settings : undefined,
    );
  jest
    .mocked(NativeFile.exists)
    .mockImplementation(
      async path => files.has(path) || path.endsWith('/index.html'),
    );
  jest
    .mocked(NativeFile.readFile)
    .mockImplementation(
      async path => files.get(path) ?? `<p>Chapter ${path}</p>`,
    );
  jest.mocked(NativeFile.writeFile).mockImplementation(async (path, text) => {
    files.set(path, text);
  });
  jest.mocked(NativeFile.moveFile).mockImplementation(async (from, to) => {
    files.set(to, files.get(from)!);
    files.delete(from);
  });
  jest.mocked(NativeFile.unlink).mockImplementation(async path => {
    files.delete(path);
  });
  mockLookup.mockImplementation(async (id: number) => ({
    id,
    novelId: 1,
    name: `Chapter ${id}`,
    path: String(id),
    isDownloaded: true,
  }));
});
afterEach(() => {
  network.mockRestore();
  jest.useRealTimers();
});

it('makes one request for 40 paragraphs during a restriction and leaves no false cache entry', async () => {
  const chapter = Array.from({ length: 40 }, (_, i) => `<p>Line ${i}</p>`).join(
    '',
  );
  network.mockResolvedValue(reply('', 429, '120'));
  await expect(translateHtml(chapter, 'ar')).rejects.toBeInstanceOf(
    GtxCooldownError,
  );
  expect(network).toHaveBeenCalledTimes(1);
  expect(files.size).toBe(0);
});

it('uses the same queue for raw and structured text and safely preserves paragraph order', async () => {
  network.mockResolvedValueOnce(reply('أول | | | | ثاني <test>'));
  const [raw, html] = await Promise.all([
    translateHtml('Hello\nWorld', 'ar'),
    translateHtml('<p>Hello</p><p>World</p>', 'ar'),
  ]);
  expect(network).toHaveBeenCalledTimes(1);
  for (const result of [raw, html]) {
    expect(result).toContain('أول');
    expect(result).toContain('ثاني &lt;test&gt;');
    expect(result.indexOf('أول')).toBeLessThan(result.indexOf('World'));
  }
});

it('retries a damaged separator in halves only, never as dozens of individual requests', async () => {
  const many = Array.from({ length: 40 }, (_, i) => `<p>Lost ${i}</p>`).join(
    '',
  );
  const work = translateForStorage(
    keyFor(23),
    many,
    settings,
    undefined,
    jest.fn(),
  ).catch(e => e);
  await tick(5000);
  expect(await work).toEqual(
    new Error('Google Free returned incomplete paragraphs'),
  );
  expect(network).toHaveBeenCalledTimes(2);
  expect(files.size).toBe(0);
});

it('does not cache a successful first chunk if the second fails', async () => {
  network
    .mockResolvedValueOnce(reply('أول'))
    .mockResolvedValueOnce(reply('', 400));
  const work = translateForStorage(
    keyFor(23),
    `<p>${'a'.repeat(4700)}</p><p>${'b'.repeat(500)}</p>`,
    settings,
    undefined,
    jest.fn(),
  ).catch(e => e);
  await tick(6000);
  expect(await work).toEqual(new Error('Google Free returned HTTP 400'));
  expect(network).toHaveBeenCalledTimes(2);
  expect(files.size).toBe(0);
});

it('does not write an echoed original as a translation', async () => {
  network.mockResolvedValueOnce(reply('Unchanged'));
  await expect(
    translateForStorage(
      keyFor(32),
      '<p>Unchanged</p>',
      settings,
      undefined,
      jest.fn(),
    ),
  ).rejects.toThrow('No complete translation');
  expect(files.size).toBe(0);
});

it('resumes after a long cooldown without dropping pending chapters or rewriting completed chapters', async () => {
  files.set(cachePath(1), cachedHtml);
  network.mockResolvedValueOnce(reply('', 429, '120'));
  const run = translateNovel(
    { ...novel, chapterIds: [1, 2, 3, 4] },
    update,
    context,
  );
  await tick(119_999);
  expect(network).toHaveBeenCalledTimes(1);
  expect(mockLookup).toHaveBeenCalledTimes(2);
  expect(progress.at(-1)?.progressText).toMatch(/paused/);
  await tick(5000);
  await run;
  expect(files.get(cachePath(1))).toBe(cachedHtml);
  for (const id of [2, 3, 4]) {
    expect(files.get(cachePath(id))).toContain('مرحبا');
  }
  expect(progress.at(-1)).toMatchObject({ isRunning: false, progress: 1 });
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  expect(network).toHaveBeenCalledTimes(4);
});

it('lists cached and undownloaded chapters separately when no work was needed', async () => {
  mockLookup.mockResolvedValueOnce({ id: 1, novelId: 1, isDownloaded: false });
  files.set(cachePath(2), cachedHtml);
  await translateNovel({ ...novel, chapterIds: [1, 2] }, update, context);
  expect(progress.at(-1)?.completionText).toBe(
    '0 translated, 1 already cached, 1 not downloaded',
  );
  expect(network).not.toHaveBeenCalled();
  expect(files.get(cachePath(2))).toBe(cachedHtml);
});

it('cleans up partial writes without reporting success or repeating the request', async () => {
  jest.mocked(NativeFile.writeFile).mockImplementationOnce(async path => {
    files.set(path, 'partial');
    expect(files.has(cachePath(52))).toBe(false);
    throw new Error('Disk full');
  });
  await expect(
    translateNovel({ ...novel, chapterIds: [52] }, update, context),
  ).rejects.toThrow('Disk full');
  expect(network).toHaveBeenCalledTimes(1);
  expect(files.size).toBe(0);
});

it('preserves the original download and reports failure after bounded retries without re-downloading', async () => {
  mockLookup.mockResolvedValueOnce({
    id: 20,
    novelId: 1,
    name: 'Chapter 20',
    isDownloaded: false,
    path: '20',
  });
  mockSource.mockResolvedValueOnce('<p>Original chapter 20</p>');
  network.mockResolvedValue(reply('', 429, '10'));
  const work = downloadChapters(
    { ...novel, chapters: [{ chapterId: 20, chapterName: 'Chapter 20' }] },
    update,
    context,
  ).catch(e => e);
  await tick(30_000);
  expect((await work).message).toContain('Translation failed');
  expect(network).toHaveBeenCalledTimes(3);
  expect(mockSource).toHaveBeenCalledTimes(1);
  expect(
    [...files.values()].some(text => text.includes('Original chapter 20')),
  ).toBe(true);
  expect(files.has(cachePath(20))).toBe(false);
  expect(context.postWarning).toHaveBeenCalledTimes(1);
});

it('aborts a waiting translation without saving anything or starting the next chapter', async () => {
  const controller = new AbortController();
  network.mockResolvedValue(reply('', 429, '60'));
  const work = translateNovel({ ...novel, chapterIds: [81, 82] }, update, {
    ...context,
    signal: controller.signal,
  }).catch(e => e);
  await tick(2000);
  controller.abort();
  await tick(100_000);
  expect(await work).toEqual(new Error('Translation cancelled'));
  expect(network).toHaveBeenCalledTimes(1);
  expect(mockLookup).toHaveBeenCalledTimes(1);
  expect(files.size).toBe(0);
});

it('processes 1,000 downloaded chapters with a long pause and no lost queue entries', async () => {
  const ids = Array.from({ length: 1000 }, (_, i) => i + 101);
  network.mockResolvedValueOnce(reply('', 429, '125'));
  const task = translateNovel({ ...novel, chapterIds: ids }, update, context);
  await tick(1_200_000);
  await task;
  expect(files.size).toBe(1000);
  expect(ids.every(id => files.get(cachePath(id))?.includes('مرحبا'))).toBe(
    true,
  );
  expect(network).toHaveBeenCalledTimes(1001);
  expect(mockLookup).toHaveBeenCalledTimes(1000);
  expect(progress.at(-1)).toMatchObject({ isRunning: false, progress: 1 });
}, 30_000);

it('does not make a failed bulk task look complete or retranslate cached successes on retry', async () => {
  network
    .mockResolvedValueOnce(reply('أول'))
    .mockResolvedValueOnce(reply('', 400))
    .mockResolvedValueOnce(reply('ثالث'));
  const job = { ...novel, chapterIds: [41, 42, 43] };
  const first = translateNovel(job, update, context).catch(e => e);
  await tick(5000);
  expect((await first).message).toContain('#42');
  expect(files.get(cachePath(41))).toContain('أول');
  expect(files.get(cachePath(43))).toContain('ثالث');
  expect(files.has(cachePath(42))).toBe(false);
  await translateNovel(job, update, context);
  expect(files.get(cachePath(42))).toContain('مرحبا');
  expect(network).toHaveBeenCalledTimes(4);
});

it('keeps paid translation independent of Google Free cooldowns', async () => {
  network.mockResolvedValueOnce(reply('', 429, '3600')).mockResolvedValueOnce({
    ok: true,
    json: async () => ({ translations: [{ text: 'نص' }] }),
  } as Response);
  await expect(translateHtml('<p>Restricted</p>', 'ar')).rejects.toBeInstanceOf(
    GtxCooldownError,
  );
  await expect(
    translateHtml('<p>Paid</p>', 'ar', { providerId: 'deepl', apiKey: 'mock' }),
  ).resolves.toContain('نص');
  expect(network).toHaveBeenCalledTimes(2);
});

const prepareBatch = (ids: number[]) => {
  mockLookup.mockImplementation(async (id: number) => ({
    id,
    novelId: 1,
    name: 'Chapter ' + id,
    path: String(id),
    isDownloaded: false,
  }));
  mockSource.mockImplementation(
    async (path: string) => '<p>Book original ' + path + '</p>',
  );
  return {
    ...novel,
    chapters: ids.map(chapterId => ({
      chapterId,
      chapterName: 'Chapter ' + chapterId,
    })),
  };
};

it('translates an imported chapter without rewriting it or marking it downloaded', async () => {
  const local = { id: 1, pluginId: 'local' };
  mockNovel.mockReturnValue(local);
  const job = downloadChapters(prepareBatch([390]), update, context);
  await tick(5000);
  await job;
  const path = getTranslationCachePath(translationKey(local, 390, settings));
  expect(files.get(path)).toContain('مرحبا');
  expect(NativeFile.writeFile).not.toHaveBeenCalledWith(
    expect.stringMatching(/\/index\.html$/),
    expect.anything(),
  );
  expect(dbManager.write).not.toHaveBeenCalled();
  expect(mockSource).not.toHaveBeenCalled();
});

it('reports progress within a single chapter taking over five minutes without caching partial text', async () => {
  const source = Array.from(
    { length: 32 },
    (_, i) => '<p>' + i + 'a'.repeat(4700) + '</p>',
  ).join('');
  const status = jest.fn();
  network.mockImplementation(async () => {
    await new Promise(resolve => setTimeout(resolve, 10_000));
    return reply('translated text');
  });
  const work = translateForStorage(
    keyFor(811),
    source,
    settings,
    undefined,
    status,
  );
  await tick(301_000);
  expect(status).toHaveBeenCalledTimes(2);
  expect(files.has(cachePath(811))).toBe(false);
  await tick(20_000);
  await work;
  expect(files.has(cachePath(811))).toBe(true);
});

it('resumes a disconnected translation from the saved original without skipping it or warning', async () => {
  const job = prepareBatch([381, 382]);
  mockInternet.mockResolvedValue(false);
  network
    .mockResolvedValueOnce(reply('translated one'))
    .mockRejectedValue(new TypeError('Network request failed'));
  const first = downloadChapters(job, update, context).catch(error => error);
  await tick(6000);
  expect(await first).toBeInstanceOf(OfflineError);
  const checkpoint = context.updateCheckpoint.mock.calls.at(-1)![0];
  expect(JSON.parse(checkpoint)).toEqual({
    nextIndex: 2,
    translationIndex: 1,
    failures: [],
  });
  expect(context.postWarning).not.toHaveBeenCalled();
  expect(files.has(cachePath(381))).toBe(true);
  expect(files.has(cachePath(382))).toBe(false);

  mockInternet.mockResolvedValue(true);
  network.mockClear().mockResolvedValue(reply('translated two'));
  await downloadChapters(job, update, { ...context, checkpoint });
  expect(network).toHaveBeenCalledTimes(1);
  expect(mockSource).toHaveBeenCalledTimes(2);
  expect(files.get(cachePath(382))).toContain('translated two');
});

it('stops bulk translation on network loss and reuses saved results on reconnect', async () => {
  const job = { ...novel, chapterIds: [4391, 4392, 4393] };
  files.set(cachePath(4391), cachedHtml);
  mockInternet.mockResolvedValue(false);
  network.mockRejectedValue(new TypeError('Offline'));
  const first = translateNovel(job, update, context).catch(error => error);
  await tick(6000);
  expect(await first).toBeInstanceOf(OfflineError);
  expect(mockLookup).not.toHaveBeenCalledWith(4393);
  mockInternet.mockResolvedValue(true);
  network.mockClear().mockResolvedValue(reply('online'));
  const second = translateNovel(job, update, context);
  await tick(1000);
  await second;
  expect(network).toHaveBeenCalledTimes(2);
  expect(files.get(cachePath(4391))).toBe(cachedHtml);
  expect(files.get(cachePath(4393))).toContain('online');
});

it('skips delayed automatic downloads if read-ahead is now off', async () => {
  const job = { ...prepareBatch([395]), readAhead: true };
  await downloadChapters(job, update, context);
  expect(mockSource).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it('shares a source request when the reader opens a chapter during read-ahead', async () => {
  const job = prepareBatch([399]);
  let finish!: (html: string) => void;
  mockSource.mockImplementationOnce(
    () =>
      new Promise<string>(resolve => {
        finish = resolve;
      }),
  );
  const downloading = downloadChapters(job, update, context);
  await tick(1);
  const reading = fetchChapter('source', '399');
  finish('<p>Shared content</p>');
  expect(await reading).toBe('<p>Shared content</p>');
  await downloading;
  expect(mockSource).toHaveBeenCalledTimes(1);
  expect(files.get(cachePath(399))).toContain('Shared content');
  await fetchChapter('source', '399');
  expect(mockSource).toHaveBeenCalledTimes(2);
});

it('restarts an interrupted source request even when the plugin is still waiting', async () => {
  const job = prepareBatch([398]);
  const pending: ((html: string) => void)[] = [];
  mockSource.mockImplementation(
    () => new Promise<string>(resolve => pending.push(resolve)),
  );
  const controller = new AbortController();
  const interrupted = downloadChapters(job, update, {
    ...context,
    signal: controller.signal,
  });
  await tick(1);
  const reading = fetchChapter('source', '398');
  controller.abort();
  const retry = downloadChapters(job, update, context);
  await expect(interrupted).rejects.toThrow('Download interrupted');
  await tick(1);
  expect(mockSource).toHaveBeenCalledTimes(2);

  pending[0]('<p>First request</p>');
  expect(await reading).toContain('First request');
  const reopened = fetchChapter('source', '398');
  pending[1]('<p>Resumed request</p>');
  expect(await reopened).toContain('Resumed request');
  await retry;
  expect(files.get(cachePath(398))).toContain('Resumed request');
  expect(mockSource).toHaveBeenCalledTimes(2);
  expect(context.postWarning).not.toHaveBeenCalled();
});

it.each([
  ['en', 'EN-US'],
  ['pt', 'PT-PT'],
  ['en-GB', 'EN-GB'],
  ['pt-BR', 'PT-BR'],
  ['ar', 'AR'],
])('sends %s to DeepL as %s', async (language, expected) => {
  network.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ translations: [{ text: 'Translated' }] }),
  } as Response);
  await translateHtml('<p>Original</p>', language, {
    providerId: 'deepl',
    apiKey: 'mock',
  });
  const body = JSON.parse(String(network.mock.calls[0][1]?.body));
  expect(body.target_lang).toBe(expected);
});

it('bills a concurrent reader and downloader only once for an identical paid translation', async () => {
  const config = { providerId: 'deepl' as const, apiKey: 'mock' };
  network.mockResolvedValue({
    ok: true,
    json: async () => ({ translations: [{ text: 'ترجمة' }] }),
  } as Response);
  const [read, saved] = await Promise.all([
    translateHtml('<p>Shared text</p>', 'ar', config),
    translateHtml('<div>Shared text</div>', 'ar', config),
  ]);
  expect(read).toContain('<p class="translated-text"');
  expect(saved).toContain('<div class="translated-text"');
  expect(network).toHaveBeenCalledTimes(1);
  await translateHtml('<p>Shared text</p>', 'ar', config);
  expect(network).toHaveBeenCalledTimes(2);
});

it('prepares the original and saved translation in one read-ahead task', async () => {
  const job = { ...prepareBatch([397]), readAhead: true };
  jest
    .mocked(getMMKVObject)
    .mockImplementation(key =>
      key === TRANSLATE_SETTINGS
        ? { ...settings, downloadNextTranslation: true }
        : undefined,
    );
  await downloadChapters(job, update, context);
  expect(mockSource).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenCalledTimes(1);
  expect(files.get(cachePath(397))).toContain('Book original 397');
  expect(files.get(cachePath(397))).toContain('مرحبا');
});

it('stops sending chapters when translation is disabled during download', async () => {
  const job = prepareBatch([801, 802, 803]);
  network.mockImplementationOnce(async () => {
    jest
      .mocked(getMMKVObject)
      .mockImplementation(key =>
        key === TRANSLATE_SETTINGS
          ? { ...settings, translateEnabled: false }
          : undefined,
      );
    return reply('translated chapter');
  });
  const work = downloadChapters(job, update, context);
  await tick(5000);
  await work;
  expect(mockSource).toHaveBeenCalledTimes(3);
  expect(network).toHaveBeenCalledTimes(1);
  expect(files.has(cachePath(801))).toBe(true);
  expect(files.has(cachePath(802))).toBe(false);
});

it('retries the interrupted chunk immediately without restarting the chapter or downloads', async () => {
  const job = prepareBatch([861, 862]);
  const chapter =
    '<p>' + 'A'.repeat(4600) + '</p><p>' + 'B'.repeat(4600) + '</p>';
  mockSource.mockResolvedValueOnce(chapter);
  network
    .mockResolvedValueOnce(reply('أول'))
    .mockResolvedValueOnce(reply('', 429))
    .mockResolvedValueOnce(reply('ثاني'))
    .mockResolvedValueOnce(reply('ثالث'));
  const work = downloadChapters(job, update, context);
  await tick(5000);
  expect(mockSource).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledTimes(2);
  expect(files.has(cachePath(861))).toBe(false);
  expect(gtxQueue.canRetryNow()).toBe(true);
  gtxQueue.retryNow();
  await tick(3000);
  await work;
  expect(gtxQueue.canRetryNow()).toBe(false);
  expect(mockSource).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledTimes(4);
  expect(network.mock.calls[2][1]?.body).toEqual(
    network.mock.calls[1][1]?.body,
  );
  expect(files.get(cachePath(861))).toMatch(/أول.*ثاني/s);
  expect(files.get(cachePath(862))).toContain('ثالث');
  expect(progress.at(-1)).toMatchObject({ isRunning: false, progress: 1 });
});

it('finishes all originals while Google waits, keeps a heartbeat and resumes only unfinished translations', async () => {
  const ids = [651, 652, 653, 654];
  const job = prepareBatch(ids);
  const controller = new AbortController();
  network
    .mockResolvedValueOnce(reply('أول'))
    .mockResolvedValueOnce(reply('', 429, '420'));
  const first = downloadChapters(job, update, {
    ...context,
    signal: controller.signal,
  }).catch(error => error);
  await tick(301000);
  expect(mockSource).toHaveBeenCalledTimes(ids.length);
  expect(
    [...files.keys()].filter(path => path.endsWith('/index.html')),
  ).toHaveLength(ids.length);
  expect(files.get(cachePath(651))).toContain('أول');
  expect(network).toHaveBeenCalledTimes(2);
  expect(
    progress.filter(p => p.progressText?.includes('paused')).length,
  ).toBeGreaterThan(2);
  expect(progress.at(-1)).toMatchObject({
    downloadedCount: 4,
    progress: 0.625,
    isRunning: true,
  });
  const checkpoint = context.updateCheckpoint.mock.calls.at(-1)![0];
  expect(JSON.parse(checkpoint)).toMatchObject({
    nextIndex: 4,
    translationIndex: 1,
    failures: [],
  });
  controller.abort();
  await first;
  const resumed = downloadChapters(job, update, { ...context, checkpoint });
  await tick(125000);
  await resumed;
  expect(mockSource).toHaveBeenCalledTimes(ids.length);
  expect(network).toHaveBeenCalledTimes(5);
  expect(files.get(cachePath(651))).toContain('أول');
  for (const id of ids.slice(1)) {
    expect(files.get(cachePath(id))).toContain('Book original ' + id);
    expect(files.get(cachePath(id))).toContain('مرحبا');
  }
  expect(progress.at(-1)).toMatchObject({ progress: 1, isRunning: false });
  expect(JSON.parse(context.updateCheckpoint.mock.calls.at(-1)![0])).toEqual({
    nextIndex: 4,
    failures: [],
  });
});

it('resumes a large two-stage batch mid-download across a disconnect and Google backoff', async () => {
  const ids = Array.from({ length: 1000 }, (_, i) => 10001 + i);
  const job = prepareBatch(ids);
  const controller = new AbortController();
  const interrupted = 301;
  mockSource.mockImplementation(async (path: string) => {
    if (path === String(ids[interrupted]) && !controller.signal.aborted) {
      controller.abort();
      throw new Error('Connection lost');
    }
    return '<p>Book original ' + path + '</p>';
  });
  await expect(
    downloadChapters(job, update, {
      ...context,
      signal: controller.signal,
    }),
  ).rejects.toThrow('Download interrupted');
  const checkpoint = context.updateCheckpoint.mock.calls.at(-1)![0];
  expect(JSON.parse(checkpoint)).toMatchObject({
    nextIndex: interrupted,
    translationIndex: 1,
    failures: [],
  });

  network
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(reply('', 429, '65'));
  const resumed = downloadChapters(job, update, { ...context, checkpoint });
  await tick(65_000);
  expect(network).toHaveBeenCalledTimes(3);
  expect(mockSource).toHaveBeenCalledTimes(ids.length + 1);
  await tick(400_000);
  await resumed;
  expect(network).toHaveBeenCalledTimes(ids.length + 2);
  expect(context.postWarning).not.toHaveBeenCalled();
  expect(JSON.parse(context.updateCheckpoint.mock.calls.at(-1)![0])).toEqual({
    nextIndex: ids.length,
    failures: [],
  });
  expect(
    ids.filter(id => {
      const text = files.get(cachePath(id));
      return !text?.includes('Book original ' + id) || !text.includes('مرحبا');
    }),
  ).toEqual([]);
  expect(progress.at(-1)).toMatchObject({ progress: 1, isRunning: false });
}, 60_000);

it('does not translate failed originals or redownload successful chapters after a source failure', async () => {
  const job = prepareBatch([711, 712, 713]);
  mockSource.mockRejectedValueOnce(new Error('Bad response'));
  const work = downloadChapters(job, update, context).catch(error => error);
  await tick(4000);
  expect((await work).message).toContain('1 of 3 chapters failed');
  expect(files.has(cachePath(711))).toBe(false);
  expect(files.has(cachePath(712))).toBe(true);
  expect(files.has(cachePath(713))).toBe(true);
  expect(network).toHaveBeenCalledTimes(2);
  expect(context.postWarning).toHaveBeenCalledTimes(1);
});

it('continues saving originals after Google exhausts the retry budget without repeating the ban per chapter', async () => {
  const job = prepareBatch([721, 722, 723, 724]);
  network.mockResolvedValue(reply('', 429, '10'));
  const work = downloadChapters(job, update, context).catch(error => error);
  await tick(30000);
  expect((await work).message).toContain('4 translations unfinished');
  expect(mockSource).toHaveBeenCalledTimes(4);
  expect(network).toHaveBeenCalledTimes(3);
  expect(
    [...files.keys()].filter(path => path.endsWith('/index.html')),
  ).toHaveLength(4);
  expect(context.postWarning).toHaveBeenCalledTimes(1);
});
