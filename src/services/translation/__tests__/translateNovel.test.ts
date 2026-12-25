import NativeFile from '@modules/native-file';
import NativeTranslator from '@modules/native-translator';

import { translateNovelChapters } from '../translateNovel';
import { parseTranslationCheckpoint } from '../translationCheckpoint';
import { hasTranslatedChapter } from '../storage';
import { translateChapter } from '../translateChapter';
import { fetchChapter } from '@services/plugin/fetch';
import { sanitizeChapterText } from '@screens/reader/utils/sanitizeChapterText';
import { getTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { sleep } from '@utils/sleep';

jest.mock('@utils/sleep', () => ({ sleep: jest.fn() }));
jest.mock('@hooks/persisted/useSettings', () => ({
  getChapterDownloadCooldownMs: () => 1500,
}));
jest.mock('../storage', () => ({ hasTranslatedChapter: jest.fn() }));
jest.mock('../translateChapter', () => ({ translateChapter: jest.fn() }));
jest.mock('@services/plugin/fetch', () => ({ fetchChapter: jest.fn() }));
jest.mock('@screens/reader/utils/sanitizeChapterText', () => ({
  sanitizeChapterText: jest.fn((_p, _n, _c, text) => `sanitized:${text}`),
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  getTranslationSettings: jest.fn(),
}));

const mockedHasTranslated = hasTranslatedChapter as jest.MockedFunction<
  typeof hasTranslatedChapter
>;
const mockedTranslate = translateChapter as jest.MockedFunction<
  typeof translateChapter
>;
const mockedFetchChapter = fetchChapter as jest.MockedFunction<
  typeof fetchChapter
>;
const mockedSettings = getTranslationSettings as jest.MockedFunction<
  typeof getTranslationSettings
>;

const data = {
  novelId: 1,
  novelName: 'Novel',
  pluginId: 'plug',
  targetLang: 'ja',
  chapters: [
    { chapterId: 10, chapterName: 'Ch 1', chapterPath: '/c1' },
    { chapterId: 11, chapterName: 'Ch 2', chapterPath: '/c2' },
  ],
};

const okResult = {
  html: '<p>t</p>',
  totalChunks: 1,
  failures: [],
  complete: true,
  empty: false,
};

let setMeta: jest.Mock;
let updateCheckpoint: jest.Mock;
let postWarning: jest.Mock;

const run = (checkpoint?: string) =>
  translateNovelChapters(data, setMeta, {
    checkpoint,
    updateCheckpoint,
    postWarning,
  });

beforeEach(() => {
  jest.clearAllMocks();
  setMeta = jest.fn();
  updateCheckpoint = jest.fn().mockResolvedValue(undefined);
  postWarning = jest.fn().mockResolvedValue(undefined);
  mockedSettings.mockReturnValue({
    enabled: true,
    config: {
      provider: 'libretranslate',
      endpoint: 'https://example.test',
      requiresApiKey: false,
    },
    targetLang: 'fr',
    sourceLang: 'auto',
    chunkSize: 40,
    requestDelayMs: 0,
    requestTimeoutMs: 1000,
  } as unknown as ReturnType<typeof getTranslationSettings>);
  jest
    .mocked(NativeTranslator.getDownloadedModels)
    .mockResolvedValue(['en', 'ja', 'ko']);
  mockedHasTranslated.mockResolvedValue(false);
  mockedTranslate.mockResolvedValue(okResult);
  (NativeFile.readFile as jest.Mock).mockResolvedValue('<p>downloaded</p>');
});

describe('translateNovelChapters', () => {
  it('translates every chapter in order', async () => {
    await run();

    expect(mockedTranslate).toHaveBeenCalledTimes(2);
    expect(mockedTranslate.mock.calls[0][0]).toEqual({
      pluginId: 'plug',
      novelId: 1,
      chapterId: 10,
    });
    expect(mockedTranslate.mock.calls[1][0]).toMatchObject({ chapterId: 11 });
  });

  it('does nothing for a novel with no chapters', async () => {
    await translateNovelChapters({ ...data, chapters: [] }, setMeta, {
      updateCheckpoint,
      postWarning,
    });
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  it('sanitizes chapter HTML before translating it', async () => {
    // The reader renders cached translations directly, so unsanitized markup
    // written here would end up on screen.
    await run();

    expect(sanitizeChapterText).toHaveBeenCalled();
    expect(mockedTranslate.mock.calls[0][1].html).toBe(
      'sanitized:<p>downloaded</p>',
    );
  });

  it('falls back to the plugin when the chapter is not downloaded', async () => {
    (NativeFile.readFile as jest.Mock).mockRejectedValue(new Error('ENOENT'));
    mockedFetchChapter.mockResolvedValue('<p>fetched</p>');

    await run();

    expect(mockedFetchChapter).toHaveBeenCalledWith('plug', '/c1');
    expect(mockedTranslate.mock.calls[0][1].html).toBe(
      'sanitized:<p>fetched</p>',
    );
  });

  it('skips chapters already translated into the target language', async () => {
    mockedHasTranslated.mockImplementation(async location =>
      location.chapterId === 10 ? true : false,
    );

    await run();

    expect(mockedTranslate).toHaveBeenCalledTimes(1);
    expect(mockedTranslate.mock.calls[0][0]).toMatchObject({ chapterId: 11 });
  });

  it('translates into the language the job was queued with', async () => {
    await run();
    expect(mockedTranslate.mock.calls[0][1].targetLang).toBe('ja');
  });

  it('keeps that language on resume even if the setting changed meanwhile', async () => {
    // Re-reading settings on resume would translate the remaining chapters
    // into a different language from those the checkpoint already skipped.
    mockedSettings.mockReturnValue({
      ...mockedSettings(),
      targetLang: 'de',
    });

    await run(JSON.stringify({ nextIndex: 1, failures: [] }));

    expect(mockedTranslate.mock.calls[0][1].targetLang).toBe('ja');
    expect(mockedHasTranslated).toHaveBeenCalledWith(
      expect.objectContaining({ chapterId: 11 }),
      'ja',
      'online',
    );
  });

  it.each([
    ['<a href="lnreader://refresh-chapter">Refresh</a>', /No readable content/],
    ['Unknown plugin: local', /Unknown plugin: local/],
  ])(
    'reports a chapter without text instead of saving %s',
    async (page, error) => {
      jest.mocked(sanitizeChapterText).mockReturnValueOnce(page);

      await expect(run()).rejects.toThrow(error);
      expect(mockedTranslate).toHaveBeenCalledTimes(data.chapters.length - 1);
    },
  );

  it('uses the engine chosen for the job, whatever the settings say', async () => {
    await translateNovelChapters({ ...data, origin: 'offline' }, setMeta, {
      updateCheckpoint,
      postWarning,
    });

    // An online translation of the chapter must not make the offline job skip it.
    expect(mockedHasTranslated).toHaveBeenCalledWith(
      expect.objectContaining({ chapterId: 10 }),
      'ja',
      'offline',
    );
    expect(mockedTranslate.mock.calls[0][1].config).toEqual({
      provider: 'ondevice',
    });
  });

  it('stops an offline job before fetching anything when its model is gone', async () => {
    jest.mocked(NativeTranslator.getDownloadedModels).mockResolvedValue(['en']);
    jest.mocked(NativeFile.readFile).mockRejectedValue(new Error('ENOENT'));

    await expect(
      translateNovelChapters({ ...data, origin: 'offline' }, setMeta, {
        updateCheckpoint,
        postWarning,
      }),
    ).rejects.toThrow(/not downloaded: 日本語/);
    expect(mockedFetchChapter).not.toHaveBeenCalled();
  });

  it('uses the last online provider when the on-device engine is the default', async () => {
    const online = {
      provider: 'libretranslate',
      endpoint: 'https://mine.test',
      requiresApiKey: false,
    } as const;
    mockedSettings.mockReturnValue({
      ...mockedSettings(),
      config: { provider: 'ondevice' },
      onlineConfig: online,
    });

    await translateNovelChapters({ ...data, origin: 'online' }, setMeta, {
      updateCheckpoint,
      postWarning,
    });

    expect(mockedTranslate.mock.calls[0][1].config).toEqual(online);
  });

  it('checkpoints after every chapter so a killed run resumes', async () => {
    await run();

    expect(updateCheckpoint).toHaveBeenCalledTimes(2);
    expect(JSON.parse(updateCheckpoint.mock.calls[0][0])).toEqual({
      nextIndex: 1,
      failures: [],
      skipped: 0,
    });
    expect(JSON.parse(updateCheckpoint.mock.calls[1][0]).nextIndex).toBe(2);
  });

  it('resumes from a checkpoint instead of redoing paid work', async () => {
    await run(JSON.stringify({ nextIndex: 1, failures: [] }));

    expect(mockedTranslate).toHaveBeenCalledTimes(1);
    expect(mockedTranslate.mock.calls[0][0]).toMatchObject({ chapterId: 11 });
  });

  it('keeps going after one chapter fails and reports it at the end', async () => {
    mockedTranslate.mockImplementation(async location =>
      location.chapterId === 10 ? Promise.reject(new Error('boom')) : okResult,
    );

    await expect(run()).rejects.toThrow(/Ch 1: boom/);
    // The second chapter still ran despite the first failing.
    expect(mockedTranslate).toHaveBeenCalledTimes(2);
  });

  it('records a partially translated chapter as a failure', async () => {
    mockedTranslate.mockResolvedValue({
      html: '<p>t</p>',
      totalChunks: 4,
      failures: [
        {
          chunkIndex: 0,
          start: 0,
          count: 40,
          kind: 'rate-limit' as const,
          retryable: true,
          message: 'slow down',
        },
      ],
      complete: false,
      empty: false,
    });

    await expect(run()).rejects.toThrow(/1\/4 sections failed/);
  });

  it('carries prior failures across a resume', async () => {
    mockedTranslate.mockResolvedValue(okResult);

    await expect(
      run(JSON.stringify({ nextIndex: 1, failures: ['Ch 1: earlier'] })),
    ).rejects.toThrow(/Ch 1: earlier/);
  });

  it('reports progress per chapter and finishes at 1', async () => {
    await run();

    const states = setMeta.mock.calls.map(([fn]) => fn({}));
    expect(states[0]).toMatchObject({ isRunning: true, progress: 0 });
    expect(states[states.length - 1]).toMatchObject({
      isRunning: false,
      progress: 1,
    });
  });
});

describe('failure warnings', () => {
  it('posts a warning as soon as the first chapter fails', async () => {
    mockedTranslate.mockImplementation(async location =>
      location.chapterId === 10 ? Promise.reject(new Error('boom')) : okResult,
    );

    await expect(run()).rejects.toThrow();

    expect(postWarning).toHaveBeenCalledTimes(1);
    expect(postWarning.mock.calls[0][1]).toBe('Ch 1: boom');
  });

  it('warns only once per run, not once per failed chapter', async () => {
    mockedTranslate.mockRejectedValue(new Error('boom'));

    await expect(run()).rejects.toThrow();

    expect(postWarning).toHaveBeenCalledTimes(1);
  });

  it('does not warn when every chapter succeeds', async () => {
    await run();
    expect(postWarning).not.toHaveBeenCalled();
  });

  it('does not re-warn on a resumed run that already recorded failures', async () => {
    mockedTranslate.mockRejectedValue(new Error('boom'));

    await expect(
      run(JSON.stringify({ nextIndex: 1, failures: ['Ch 1: earlier'] })),
    ).rejects.toThrow();

    expect(postWarning).not.toHaveBeenCalled();
  });

  it('warns after the checkpoint is saved, so a crash in between loses nothing', async () => {
    mockedTranslate.mockRejectedValue(new Error('boom'));
    const order: string[] = [];
    updateCheckpoint.mockImplementation(async () => {
      order.push('checkpoint');
    });
    postWarning.mockImplementation(async () => {
      order.push('warning');
    });

    await expect(run()).rejects.toThrow();

    expect(order.slice(0, 2)).toEqual(['checkpoint', 'warning']);
  });
});

describe('chapters already in the target language', () => {
  const inTarget = { ...okResult, totalChunks: 0, inTargetLanguage: true };
  const lastMeta = () =>
    setMeta.mock.calls.reduce((meta, [transform]) => transform(meta), {});

  it('are reported as skipped, with the reason, and do not fail', async () => {
    mockedTranslate.mockResolvedValueOnce(inTarget);

    await run();

    expect(postWarning).not.toHaveBeenCalled();
    expect(lastMeta().completionText).toBe(
      'Skipped 1 chapter that already appears to be in 日本語',
    );
  });

  it('stay counted when the run is resumed', async () => {
    mockedTranslate.mockResolvedValue(inTarget);

    await run(JSON.stringify({ nextIndex: 1, failures: [], skipped: 1 }));

    expect(lastMeta().completionText).toBe(
      'Skipped 2 chapters that already appear to be in 日本語',
    );
  });
});

describe('pauses between chapters', () => {
  const offline = () =>
    translateNovelChapters({ ...data, origin: 'offline' }, setMeta, {
      updateCheckpoint,
      postWarning,
    });

  it('follow a chapter fetched from the source, even if it then fails', async () => {
    jest.mocked(NativeFile.readFile).mockRejectedValue(new Error('ENOENT'));
    mockedFetchChapter.mockResolvedValue('<p>fetched</p>');
    mockedTranslate.mockRejectedValue(new Error('boom'));

    await expect(offline()).rejects.toThrow(/boom/);

    // Two chapters, so one pause: none is owed after the last.
    expect(jest.mocked(sleep).mock.calls).toEqual([[1500]]);
  });

  it('are not needed offline for chapters read from the device', async () => {
    await offline();

    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('parseTranslationCheckpoint', () => {
  it('starts from zero with no checkpoint', () => {
    expect(parseTranslationCheckpoint(undefined, 5)).toEqual({
      nextIndex: 0,
      failures: [],
      skipped: 0,
    });
  });

  it('round-trips a valid checkpoint', () => {
    expect(
      parseTranslationCheckpoint(
        JSON.stringify({ nextIndex: 2, failures: ['a'] }),
        5,
      ),
    ).toEqual({ nextIndex: 2, failures: ['a'], skipped: 0 });
  });

  it('clamps an index past the end of a shorter chapter list', () => {
    expect(
      parseTranslationCheckpoint(JSON.stringify({ nextIndex: 99 }), 5),
    ).toMatchObject({ nextIndex: 5 });
  });

  it('recovers from malformed data rather than throwing', () => {
    expect(parseTranslationCheckpoint('not json', 5)).toEqual({
      nextIndex: 0,
      failures: [],
      skipped: 0,
    });
    expect(
      parseTranslationCheckpoint(JSON.stringify({ nextIndex: 'x' }), 5),
    ).toMatchObject({ nextIndex: 0 });
  });

  it('drops non-string entries from failures', () => {
    expect(
      parseTranslationCheckpoint(
        JSON.stringify({ nextIndex: 1, failures: ['a', 3, null] }),
        5,
      ),
    ).toMatchObject({ failures: ['a'] });
  });
});
