import { act, renderHook, waitFor } from '@testing-library/react-native';

import useChapterTranslation from '../useChapterTranslation';
import { showToast } from '@utils/showToast';
import {
  getTranslationProvider,
  hasApiKey,
  hasSavedTranslation,
  readSavedTranslation,
  translateChapter,
} from '@services/translation';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { ChapterInfo, NovelInfo } from '@database/types';

jest.mock('@services/translation', () => ({
  ...jest.requireActual('@services/translation/types'),
  getTranslationProvider: jest.fn(),
  hasApiKey: jest.fn(),
  hasSavedTranslation: jest.fn(),
  languageLabel: (code: string) => code,
  readSavedTranslation: jest.fn(),
  translateChapter: jest.fn(),
}));
jest.mock('@hooks/persisted/useTranslationSettings', () => ({
  useTranslationSettings: jest.fn(),
}));
jest.mock('@hooks/persisted/useNovelTranslationSettings', () => ({
  useNovelTranslationSettings: jest.fn(),
}));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));

const mockedSettings = useTranslationSettings as jest.MockedFunction<
  typeof useTranslationSettings
>;
const mockedNovelSettings = useNovelTranslationSettings as jest.MockedFunction<
  typeof useNovelTranslationSettings
>;
const mockedProvider = getTranslationProvider as jest.Mock;
const mockedHasApiKey = hasApiKey as jest.MockedFunction<typeof hasApiKey>;
const mockedReadCached = readSavedTranslation as jest.MockedFunction<
  typeof readSavedTranslation
>;
const mockedHasSaved = jest.mocked(hasSavedTranslation);
const mockedTranslate = translateChapter as jest.MockedFunction<
  typeof translateChapter
>;

const novel = { id: 1, pluginId: 'plug', name: 'Novel' } as NovelInfo;
const chapter = { id: 7, novelId: 1, name: 'Ch 1' } as ChapterInfo;
const ORIGINAL = '<p>original</p>';

const setSettings = (overrides: Record<string, unknown> = {}) => {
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
    setTranslationSettings: jest.fn(),
    setProvider: jest.fn(),
    setProviderConfig: jest.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useTranslationSettings>);
};

const setProviderRequiresKey = (requires: boolean) => {
  mockedProvider.mockReturnValue({
    id: 'libretranslate',
    isLocal: false,
    requiresApiKey: () => requires,
  });
};

const okResult = (html: string) => ({
  html,
  totalChunks: 1,
  failures: [],
  complete: true,
  empty: false,
});

const setNovelSettings = (overrides: Record<string, unknown> = {}) => {
  mockedNovelSettings.mockReturnValue({
    autoTranslate: false,
    targetLang: undefined,
    setNovelTranslationSettings: jest.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useNovelTranslationSettings>);
};

beforeEach(() => {
  jest.clearAllMocks();
  setSettings();
  setNovelSettings();
  setProviderRequiresKey(false);
  mockedReadCached.mockResolvedValue(undefined);
  mockedHasSaved.mockResolvedValue(false);
  mockedTranslate.mockResolvedValue(okResult('<p>traduit</p>'));
});

const mockLoadChapter = jest.fn();

type HookProps = {
  documentChapter: ChapterInfo;
  activeChapter: ChapterInfo;
  html: string;
  originalMissing?: boolean;
  activeOriginalMissing?: boolean;
};

/**
 * `documentChapter` is what `html` belongs to; `activeChapter` is the one
 * being read. They only differ once infinite scrolling has moved the reader
 * into a chapter appended below the document.
 */
const renderWith = (initialProps: HookProps) =>
  renderHook<ReturnType<typeof useChapterTranslation>, HookProps>(
    ({
      documentChapter,
      activeChapter,
      html,
      originalMissing,
      activeOriginalMissing,
    }) =>
      useChapterTranslation(novel, {
        documentChapter,
        activeChapter,
        originalHtml: html,
        originalMissing,
        activeOriginalMissing,
        loadChapter: mockLoadChapter,
      }),
    { initialProps },
  );

const render = () =>
  renderWith({
    documentChapter: chapter,
    activeChapter: chapter,
    html: ORIGINAL,
  });

describe('availability', () => {
  it('hides the control when translation is disabled', () => {
    setSettings({ enabled: false });
    const { result } = render();
    expect(result.current.translation.translationAvailable).toBe(false);
  });

  it('shows the control when the provider needs no key', () => {
    const { result } = render();
    expect(result.current.translation.translationAvailable).toBe(true);
  });

  it('hides the control when a required key is missing', async () => {
    setProviderRequiresKey(true);
    mockedHasApiKey.mockResolvedValue(false);

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translationAvailable).toBe(false),
    );
  });

  it('shows the control once a required key is present', async () => {
    setProviderRequiresKey(true);
    mockedHasApiKey.mockResolvedValue(true);

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translationAvailable).toBe(true),
    );
  });

  it('hides the control when the secure store cannot be read', async () => {
    setProviderRequiresKey(true);
    mockedHasApiKey.mockRejectedValue(new Error('keystore down'));

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translationAvailable).toBe(false),
    );
  });
});

describe('toggling', () => {
  it('renders the original text before translating', () => {
    const { result } = render();
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });

  it('swaps in the translation on toggle', async () => {
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
    expect(result.current.translation.showTranslation).toBe(true);
  });

  it('reverts to the original on a second toggle', async () => {
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());
    await waitFor(() =>
      expect(result.current.translation.showTranslation).toBe(true),
    );

    await act(async () => result.current.translation.toggleTranslation());

    expect(result.current.translation.showTranslation).toBe(false);
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });

  it('does not re-translate when toggling back on', async () => {
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());
    await waitFor(() =>
      expect(result.current.translation.showTranslation).toBe(true),
    );
    await act(async () => result.current.translation.toggleTranslation());
    await act(async () => result.current.translation.toggleTranslation());

    expect(mockedTranslate).toHaveBeenCalledTimes(1);
    expect(result.current.displayedHtml).toBe('<p>traduit</p>');
  });

  it('serves a cached translation without calling the provider', async () => {
    mockedReadCached.mockResolvedValue('<p>from disk</p>');
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>from disk</p>'),
    );
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  it('keeps showing the original when translation fails', async () => {
    mockedTranslate.mockRejectedValue(new Error('boom'));
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    expect(result.current.displayedHtml).toBe(ORIGINAL);
    expect(result.current.translation.showTranslation).toBe(false);
  });

  it('surfaces partial failures while still showing the translation', async () => {
    mockedTranslate.mockResolvedValue({
      html: '<p>partly</p>',
      totalChunks: 3,
      failures: [
        {
          chunkIndex: 1,
          start: 40,
          count: 40,
          kind: 'rate-limit',
          retryable: true,
          message: 'slow down',
        },
      ],
      complete: false,
      empty: false,
    });

    const { result } = render();
    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>partly</p>'),
    );
    expect(result.current.translation.translationFailures).toHaveLength(1);
  });

  it('leaves the original in place when there is nothing to translate', async () => {
    mockedTranslate.mockResolvedValue({
      html: ORIGINAL,
      totalChunks: 0,
      failures: [],
      complete: true,
      empty: true,
    });

    const { result } = render();
    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    expect(result.current.translation.showTranslation).toBe(false);
  });

  it('passes the configured languages and pacing to the service', async () => {
    const { result } = render();
    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalled());
    expect(mockedTranslate).toHaveBeenCalledWith(
      { pluginId: 'plug', novelId: 1, chapterId: 7 },
      expect.objectContaining({
        html: ORIGINAL,
        targetLang: 'fr',
        sourceLang: 'auto',
        chunkSize: 40,
      }),
    );
  });
});

describe('chapter changes', () => {
  it('drops the previous chapter’s translation', async () => {
    const { result, rerender } = renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });

    await act(async () => result.current.translation.toggleTranslation());
    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );

    const nextChapter = { ...chapter, id: 8 } as ChapterInfo;
    rerender({
      documentChapter: nextChapter,
      activeChapter: nextChapter,
      html: '<p>next chapter</p>',
    });

    // Critical: never show chapter 7's translation against chapter 8's text.
    expect(result.current.displayedHtml).toBe('<p>next chapter</p>');
    expect(result.current.translation.showTranslation).toBe(false);
  });
});

describe('per-novel settings', () => {
  it('translates on open when auto-translate is on for the novel', async () => {
    setNovelSettings({ autoTranslate: true });

    const { result } = render();

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
  });

  it('does not translate on open when auto-translate is off', async () => {
    const { result } = render();

    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    expect(mockedTranslate).not.toHaveBeenCalled();
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });

  it('respects an explicit toggle-off over auto-translate', async () => {
    setNovelSettings({ autoTranslate: true });
    const { result } = render();

    await waitFor(() =>
      expect(result.current.translation.showTranslation).toBe(true),
    );

    await act(async () => result.current.translation.toggleTranslation());

    // Auto-translate must not immediately undo the reader's own choice.
    expect(result.current.translation.showTranslation).toBe(false);
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });

  it('uses the per-novel language override when set', async () => {
    setNovelSettings({ targetLang: 'de' });
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalled());
    expect(mockedTranslate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetLang: 'de' }),
    );
  });

  it('falls back to the global language when no override is set', async () => {
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalled());
    expect(mockedTranslate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetLang: 'fr' }),
    );
  });
});

describe('infinite scrolling', () => {
  const appended = { ...chapter, id: 8, name: 'Ch 2' } as ChapterInfo;

  it('never caches the document chapter’s text under the appended chapter’s id', async () => {
    setNovelSettings({ autoTranslate: true });
    const { rerender } = renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });
    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));

    // Scrolling into an appended chapter changes the active chapter while the
    // document — and so the HTML — still belongs to chapter 7.
    rerender({
      documentChapter: chapter,
      activeChapter: appended,
      html: ORIGINAL,
    });

    // The wrong call, if any, only happens after an async cache read, so a
    // bare waitFor would pass before it had the chance to.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
    expect(mockedReadCached).not.toHaveBeenCalledWith(
      expect.objectContaining({ chapterId: appended.id }),
      expect.anything(),
    );
    for (const [location, options] of mockedTranslate.mock.calls) {
      expect(location.chapterId).toBe(chapter.id);
      expect(options.html).toBe(ORIGINAL);
    }
  });

  it('offers the original for an appended chapter shown as its saved translation', () => {
    const { result } = renderWith({
      documentChapter: chapter,
      activeChapter: appended,
      html: ORIGINAL,
      activeOriginalMissing: true,
    });
    expect(result.current.translation.showTranslation).toBe(true);

    act(() => result.current.translation.toggleTranslation());

    expect(mockLoadChapter).toHaveBeenCalledWith(appended);
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  it('rebuilds the document around the appended chapter before translating it', async () => {
    const { result } = renderWith({
      documentChapter: chapter,
      activeChapter: appended,
      html: ORIGINAL,
    });

    await act(async () => result.current.translation.toggleTranslation());

    expect(mockLoadChapter).toHaveBeenCalledWith(appended);
    // Translating now would pair chapter 7's HTML with chapter 8.
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  it('translates the appended chapter once it becomes the document', async () => {
    const { result, rerender } = renderWith({
      documentChapter: chapter,
      activeChapter: appended,
      html: ORIGINAL,
    });
    await act(async () => result.current.translation.toggleTranslation());

    rerender({
      documentChapter: appended,
      activeChapter: appended,
      html: '<p>chapter two</p>',
    });

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));
    expect(mockedTranslate.mock.calls[0][0]).toMatchObject({ chapterId: 8 });
    expect(mockedTranslate.mock.calls[0][1].html).toBe('<p>chapter two</p>');
  });

  describe('while the provider is unusable', () => {
    beforeEach(() => {
      setProviderRequiresKey(true);
      mockedHasApiKey.mockResolvedValue(false);
      mockedHasSaved.mockImplementation(
        async location => location.chapterId === appended.id,
      );
      mockedReadCached.mockResolvedValue('<p>sauvé</p>');
    });

    it('shows the control for an appended chapter with a saved translation', async () => {
      const { result, rerender } = renderWith({
        documentChapter: chapter,
        activeChapter: chapter,
        html: ORIGINAL,
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.translation.translationAvailable).toBe(false);

      rerender({
        documentChapter: chapter,
        activeChapter: appended,
        html: ORIGINAL,
        activeOriginalMissing: true,
      });
      await waitFor(() =>
        expect(result.current.translation.translationAvailable).toBe(true),
      );
      expect(result.current.translation.showTranslation).toBe(true);
    });

    it('opens the saved translation of the appended chapter on a tap', async () => {
      const { result, rerender } = renderWith({
        documentChapter: chapter,
        activeChapter: appended,
        html: ORIGINAL,
      });
      await waitFor(() =>
        expect(result.current.translation.translationAvailable).toBe(true),
      );
      await act(async () => result.current.translation.toggleTranslation());

      rerender({
        documentChapter: appended,
        activeChapter: appended,
        html: '<p>chapter two</p>',
      });

      await waitFor(() =>
        expect(result.current.displayedHtml).toBe('<p>sauvé</p>'),
      );
      expect(mockedTranslate).not.toHaveBeenCalled();
    });
  });

  it('does not open a saved translation by itself without a usable provider', async () => {
    setNovelSettings({ autoTranslate: true });
    setProviderRequiresKey(true);
    mockedHasApiKey.mockResolvedValue(false);
    mockedHasSaved.mockResolvedValue(true);

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translationAvailable).toBe(true),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockedReadCached).not.toHaveBeenCalled();
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });

  it('does not swap in a translation that finishes after the reader scrolled on', async () => {
    let finish: (
      value: Awaited<ReturnType<typeof translateChapter>>,
    ) => void = () => {};
    mockedTranslate.mockImplementation(
      () => new Promise(resolve => (finish = resolve)),
    );
    const { result, rerender } = renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });
    await act(async () => result.current.translation.toggleTranslation());

    rerender({
      documentChapter: chapter,
      activeChapter: appended,
      html: ORIGINAL,
    });
    await act(async () => finish(okResult('<p>traduit</p>')));

    // Swapping the document now would throw the reader back to chapter 7.
    expect(result.current.displayedHtml).toBe(ORIGINAL);
  });
});

describe('automatic attempts', () => {
  it('tries auto-translate once per chapter instead of looping on failure', async () => {
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockRejectedValue(new Error('no key'));

    const { result } = render();

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    // Give a looping effect every chance to fire again.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the chapter has nothing to translate', async () => {
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockResolvedValue({
      html: ORIGINAL,
      totalChunks: 0,
      failures: [],
      complete: true,
      empty: true,
    });

    render();

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
  });

  it('still lets a tap retry after an automatic attempt failed', async () => {
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockRejectedValueOnce(new Error('flaky'));

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));

    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
    expect(mockedTranslate).toHaveBeenCalledTimes(2);
  });

  it('tries again when the target language changes', async () => {
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockRejectedValue(new Error('unsupported'));

    const { rerender } = render();
    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));

    setNovelSettings({ autoTranslate: true, targetLang: 'de' });
    rerender({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });

    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(2));
  });
});

describe('retrying a partial translation', () => {
  const partial = {
    html: '<p>partly</p>',
    totalChunks: 2,
    failures: [
      {
        chunkIndex: 1,
        start: 40,
        count: 40,
        kind: 'rate-limit' as const,
        retryable: true,
        message: 'slow down',
      },
    ],
    complete: false,
    empty: false,
  };

  it('translates again when a partial result is turned off and on', async () => {
    mockedTranslate.mockResolvedValueOnce(partial);
    const { result } = render();

    await act(async () => result.current.translation.toggleTranslation());
    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>partly</p>'),
    );
    await act(async () => result.current.translation.toggleTranslation());
    await act(async () => result.current.translation.toggleTranslation());

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
    expect(mockedTranslate).toHaveBeenCalledTimes(2);
  });
});

describe('returning to a translated chapter', () => {
  const other = { ...chapter, id: 9, name: 'Ch 3' } as ChapterInfo;
  const settle = () =>
    act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });

  it('restores the translation the reader turned on', async () => {
    const { result, rerender } = render();
    await act(async () => result.current.translation.toggleTranslation());
    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );

    rerender({
      documentChapter: other,
      activeChapter: other,
      html: '<p>b</p>',
    });
    // The translation is complete, so it was cached; coming back serves it.
    mockedReadCached.mockResolvedValue('<p>traduit</p>');
    rerender({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
  });

  it('restores an auto-translated chapter from the cache', async () => {
    setNovelSettings({ autoTranslate: true });
    const { result, rerender } = render();
    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );

    rerender({
      documentChapter: other,
      activeChapter: other,
      html: '<p>b</p>',
    });
    await settle();
    mockedReadCached.mockResolvedValue('<p>traduit</p>');
    rerender({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });

    await waitFor(() =>
      expect(result.current.displayedHtml).toBe('<p>traduit</p>'),
    );
  });

  it('still does not retry an automatic failure on return', async () => {
    // Coming back is not the user asking again; a broken key would otherwise
    // fire another failing request on every visit to the chapter.
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockRejectedValue(new Error('no key'));
    const { rerender } = render();
    await waitFor(() => expect(mockedTranslate).toHaveBeenCalledTimes(1));
    await settle();

    rerender({
      documentChapter: other,
      activeChapter: other,
      html: '<p>b</p>',
    });
    await settle();
    const callsBeforeReturn = mockedTranslate.mock.calls.length;
    rerender({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });
    await settle();

    expect(
      mockedTranslate.mock.calls
        .slice(callsBeforeReturn)
        .filter(([location]) => location.chapterId === chapter.id),
    ).toHaveLength(0);
  });
});

describe('saved translations', () => {
  it('shows the control for a saved translation while the provider is unusable', async () => {
    setProviderRequiresKey(true);
    mockedHasApiKey.mockResolvedValue(false);
    mockedHasSaved.mockResolvedValue(true);
    mockedReadCached.mockResolvedValue('<p>sauvé</p>');

    const { result } = render();
    await waitFor(() =>
      expect(result.current.translation.translationAvailable).toBe(true),
    );
    await act(async () => result.current.translation.toggleTranslation());

    expect(result.current.displayedHtml).toBe('<p>sauvé</p>');
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  it('prefers the kind the selected provider makes', async () => {
    setSettings({ config: { provider: 'ondevice' } });

    const { result } = render();
    await act(async () => result.current.translation.toggleTranslation());

    expect(mockedReadCached).toHaveBeenCalledWith(
      expect.objectContaining({ chapterId: 7 }),
      'fr',
      'offline',
    );
  });

  it('does not look for saved files when translation is disabled', () => {
    setSettings({ enabled: false });
    render();
    expect(mockedHasSaved).not.toHaveBeenCalled();
    expect(mockedReadCached).not.toHaveBeenCalled();
  });
});

describe('a chapter without text', () => {
  it('is never translated, neither automatically nor on a tap', async () => {
    setNovelSettings({ autoTranslate: true });
    const { result } = renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: '<a href="lnreader://refresh-chapter">Refresh</a>',
    });
    await act(async () => result.current.translation.toggleTranslation());

    expect(mockedTranslate).not.toHaveBeenCalled();
    expect(result.current.translation.showTranslation).toBe(false);
  });
});

describe('when the original could not be loaded', () => {
  const renderSavedOnly = () =>
    renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: '<p>sauvé</p>',
      originalMissing: true,
    });

  it('reports the translation as shown, and a tap tries the original again', () => {
    const { result } = renderSavedOnly();
    expect(result.current.translation.showTranslation).toBe(true);

    act(() => result.current.translation.toggleTranslation());

    expect(mockLoadChapter).toHaveBeenCalledWith(chapter);
    expect(mockedTranslate).not.toHaveBeenCalled();
  });

  const message = 'The original chapter could not be loaded';
  const appended = { id: 8, novelId: 1, name: 'Ch 2' } as ChapterInfo;

  it.each([
    ['the document chapter', chapter],
    ['an appended chapter', appended],
  ])('says so once when a retry of %s fails', async (_, active) => {
    mockLoadChapter.mockResolvedValueOnce({ originalMissing: true });
    const { result } = renderWith({
      documentChapter: chapter,
      activeChapter: active,
      html: '<p>sauvé</p>',
      originalMissing: true,
      activeOriginalMissing: true,
    });

    await act(async () => result.current.translation.toggleTranslation());

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(message);
  });

  it('says nothing when the original loads on retry', async () => {
    mockLoadChapter.mockResolvedValueOnce({ originalMissing: false });
    const { result } = renderSavedOnly();

    await act(async () => result.current.translation.toggleTranslation());

    expect(showToast).not.toHaveBeenCalled();
  });

  it('says nothing once the reader is on another chapter', async () => {
    let finish!: (loaded: { originalMissing: boolean }) => void;
    mockLoadChapter.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    const { result, rerender } = renderSavedOnly();
    act(() => result.current.translation.toggleTranslation());

    rerender({
      documentChapter: chapter,
      activeChapter: appended,
      html: '<p>sauvé</p>',
      originalMissing: true,
    });
    await act(async () => finish({ originalMissing: true }));

    expect(showToast).not.toHaveBeenCalled();
  });

  it('never translates the translation', async () => {
    setNovelSettings({ autoTranslate: true });
    const { result } = renderSavedOnly();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedReadCached).not.toHaveBeenCalled();
    expect(mockedTranslate).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    expect(result.current.translation.translating).toBe(false);
  });
});

describe('a chapter already in the target language', () => {
  it('keeps the original, says why and does not retry by itself', async () => {
    setNovelSettings({ autoTranslate: true });
    mockedTranslate.mockResolvedValue({
      ...okResult(ORIGINAL),
      inTargetLanguage: true,
    });

    const { result } = renderWith({
      documentChapter: chapter,
      activeChapter: chapter,
      html: ORIGINAL,
    });

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        'This chapter already appears to be in fr',
      ),
    );
    await waitFor(() =>
      expect(result.current.translation.translating).toBe(false),
    );
    expect(result.current.translation.showTranslation).toBe(false);
    expect(result.current.displayedHtml).toBe(ORIGINAL);
    expect(mockedTranslate).toHaveBeenCalledTimes(1);
  });
});
