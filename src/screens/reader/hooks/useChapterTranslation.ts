/**
 * Per-chapter translation state for the reader.
 *
 * Implements spec §6.1: a toggle that swaps the displayed text between the
 * translated and original version of the current chapter, with the choice
 * remembered per chapter for the session.
 *
 * Composed in `ChapterContext` rather than inside `useChapter` so the chapter
 * loading pipeline stays untouched — this hook only ever transforms the HTML
 * `useChapter` already produced.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ChapterInfo, NovelInfo } from '@database/types';
import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';
import {
  TranslationError,
  getTranslationProvider,
  hasApiKey,
  hasSavedTranslation,
  languageLabel,
  providerOrigin,
  readSavedTranslation,
  translateChapter,
  type ChunkFailure,
} from '@services/translation';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';

import { isEmptyChapterHtml } from '../utils/emptyChapter';

/** Stable identity so resetting failures never triggers a render loop. */
const NO_FAILURES: ChunkFailure[] = [];

export interface ChapterTranslation {
  /** Whether to render the translate control at all (spec option (c)). */
  translationAvailable: boolean;
  /** Whether the translated text is currently on screen. */
  showTranslation: boolean;
  translating: boolean;
  /** Chunks that failed in the last run, for a partial-failure notice. */
  translationFailures: ChunkFailure[];
  toggleTranslation: () => void;
}

interface UseChapterTranslationOptions {
  /**
   * The chapter `originalHtml` belongs to. With infinite scrolling this is
   * not necessarily the chapter being read, and translation must always be
   * keyed by the chapter its HTML came from, or one chapter's text gets
   * cached under another's id.
   */
  documentChapter: ChapterInfo;
  originalHtml: string;
  /**
   * `originalHtml` is really the saved translation, because the original could
   * not be loaded. It must not be translated again.
   */
  originalMissing?: boolean;
  /** The chapter being read, which infinite scrolling can move past the document. */
  activeChapter: ChapterInfo;
  /** Like `originalMissing`, for the chapter being read. */
  activeOriginalMissing?: boolean;
  /** Rebuilds the reader document around a chapter, as navigating to it does. */
  loadChapter: (
    chapter: ChapterInfo,
  ) => Promise<{ originalMissing: boolean } | undefined>;
}

export default function useChapterTranslation(
  novel: NovelInfo,
  {
    documentChapter,
    originalHtml,
    originalMissing = false,
    activeChapter,
    activeOriginalMissing = false,
    loadChapter,
  }: UseChapterTranslationOptions,
) {
  const {
    enabled,
    config,
    targetLang: globalTargetLang,
    sourceLang,
    ...settings
  } = useTranslationSettings();
  const { autoTranslate, targetLang: novelTargetLang } =
    useNovelTranslationSettings(novel.id);

  /** A per-novel language overrides the global one; otherwise it follows it. */
  const targetLang = novelTargetLang ?? globalTargetLang;

  const [keyPresent, setKeyPresent] = useState(false);
  /** The chapter found to have a saved translation, if any. */
  const [savedChapterId, setSavedChapterId] = useState<number>();
  const [showTranslation, setShowTranslation] = useState(false);
  const [translatedHtml, setTranslatedHtml] = useState<string>();
  const [translating, setTranslating] = useState(false);
  const [translationFailures, setTranslationFailures] =
    useState<ChunkFailure[]>(NO_FAILURES);
  /** Lets document changes reset state during render instead of in an effect. */
  const [renderedChapterId, setRenderedChapterId] = useState(
    documentChapter.id,
  );

  /**
   * Which chapters the reader has toggled on this session. Spec §6.1 asks for
   * the choice to survive navigation within a session without persisting it,
   * so a ref is the whole mechanism.
   */
  const sessionToggles = useRef(new Map<number, boolean>());
  /**
   * Attempts that did not produce a complete translation, keyed by chapter,
   * language and provider. A failed attempt leaves nothing translated, which
   * would otherwise satisfy the auto-translate condition again as soon as
   * `translating` clears and retry forever. A tap on the control, or a change
   * of language or provider, is what earns another try.
   *
   * A complete translation removes its key: it is cached, so restoring it
   * when the reader comes back to the chapter costs nothing.
   */
  const attempted = useRef(new Set<string>());
  const abortRef = useRef<AbortController>(null);
  /** Guards against a slow translation publishing after the document changed. */
  const chapterIdRef = useRef(documentChapter.id);
  const activeChapterIdRef = useRef(activeChapter.id);

  useEffect(() => {
    chapterIdRef.current = documentChapter.id;
  }, [documentChapter.id]);

  useEffect(() => {
    activeChapterIdRef.current = activeChapter.id;
  }, [activeChapter.id]);

  const attemptKey = useCallback(
    (chapterId: number) => `${chapterId}|${targetLang}|${config.provider}`,
    [targetLang, config.provider],
  );

  /**
   * Whether the active provider needs a key. Derived during render — only the
   * lookup of whether that key actually exists has to be asynchronous.
   */
  const keyRequired = useMemo(
    () =>
      enabled && getTranslationProvider(config.provider).requiresApiKey(config),
    [enabled, config],
  );

  useEffect(() => {
    if (!keyRequired) {
      return undefined;
    }
    let cancelled = false;

    hasApiKey(config.provider)
      .then(present => {
        if (!cancelled) {
          setKeyPresent(present);
        }
      })
      // A secure-store failure means we cannot prove the key exists, so the
      // control stays hidden rather than promising something that won't work.
      .catch(() => {
        if (!cancelled) {
          setKeyPresent(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [keyRequired, config.provider]);

  /**
   * A provider needing a key it doesn't have is not usable, and the control
   * stays hidden rather than appearing and then failing on tap.
   */
  const configured = enabled && (!keyRequired || keyPresent);

  // A saved translation needs no provider to be read, so the control is also
  // shown for a chapter that has one while the provider isn't usable. It follows
  // the chapter being read, which infinite scrolling can move past the document.
  const lookForSaved = enabled && !configured;
  useEffect(() => {
    if (!lookForSaved) {
      return undefined;
    }
    let cancelled = false;
    const { id: chapterId, novelId } = activeChapter;
    hasSavedTranslation(
      { pluginId: novel.pluginId, novelId, chapterId },
      targetLang,
    )
      .catch(() => false)
      .then(saved => {
        if (!cancelled) {
          setSavedChapterId(saved ? chapterId : undefined);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [lookForSaved, activeChapter, novel.pluginId, targetLang]);

  const available =
    configured || (lookForSaved && savedChapterId === activeChapter.id);

  const runTranslation = useCallback(
    async (chapterId: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      attempted.current.add(attemptKey(chapterId));

      setTranslating(true);
      setTranslationFailures(NO_FAILURES);

      const location = {
        pluginId: novel.pluginId,
        novelId: documentChapter.novelId,
        chapterId,
      };
      const isStale = () =>
        controller.signal.aborted || chapterIdRef.current !== chapterId;
      /**
       * Swapping the document's HTML rebuilds the reader around the document
       * chapter. Once infinite scrolling has carried the reader into a chapter
       * appended below it, that would throw them back a chapter, so a result
       * that arrives then is left in the cache instead of being shown.
       */
      const readerLeftDocument = () => activeChapterIdRef.current !== chapterId;

      try {
        // A cached translation makes re-toggling free, and is what makes the
        // session-restore path below cheap.
        const cached = await readSavedTranslation(
          location,
          targetLang,
          providerOrigin(config.provider),
        );
        if (isStale()) {
          return;
        }
        if (cached) {
          attempted.current.delete(attemptKey(chapterId));
          setTranslatedHtml(cached);
          if (!readerLeftDocument()) {
            setShowTranslation(true);
            sessionToggles.current.set(chapterId, true);
          }
          return;
        }

        if (originalMissing) {
          showToast(getString('translation.originalUnavailable'));
          return;
        }

        if (isEmptyChapterHtml(originalHtml)) {
          showToast(getString('translation.nothingToTranslate'));
          return;
        }

        const result = await translateChapter(location, {
          html: originalHtml,
          config,
          targetLang,
          sourceLang,
          chunkSize: settings.chunkSize,
          requestDelayMs: settings.requestDelayMs,
          requestTimeoutMs: settings.requestTimeoutMs,
          maxParallel: settings.maxParallelTranslations,
          signal: controller.signal,
        });

        if (isStale()) {
          return;
        }

        if (result.empty) {
          showToast(getString('translation.nothingToTranslate'));
          return;
        }

        // The attempt stays recorded, or auto-translate would ask again.
        if (result.inTargetLanguage) {
          showToast(
            getString('translation.alreadyInLanguage', {
              language: languageLabel(targetLang),
            }),
          );
          return;
        }

        if (result.complete) {
          attempted.current.delete(attemptKey(chapterId));
        }
        setTranslatedHtml(result.html);
        setTranslationFailures(result.failures);
        if (readerLeftDocument()) {
          return;
        }
        setShowTranslation(true);
        sessionToggles.current.set(chapterId, true);

        // Partial failure is surfaced rather than passed off as a clean
        // translation — the rest of the chapter is still readable.
        if (!result.complete) {
          showToast(
            getString('translation.partialFailure', {
              failed: result.failures.length,
              total: result.totalChunks,
            }),
          );
        }
      } catch (error) {
        if (isStale()) {
          return;
        }
        showToast(
          error instanceof TranslationError
            ? error.message
            : getString('translation.failed'),
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setTranslating(false);
        }
      }
    },
    [
      attemptKey,
      novel.pluginId,
      documentChapter.novelId,
      originalHtml,
      originalMissing,
      config,
      targetLang,
      sourceLang,
      settings.chunkSize,
      settings.requestDelayMs,
      settings.requestTimeoutMs,
      settings.maxParallelTranslations,
    ],
  );

  // Drop the previous document's translation during render, so the reader
  // never paints one chapter's text against another's translation.
  if (documentChapter.id !== renderedChapterId) {
    setRenderedChapterId(documentChapter.id);
    setTranslating(false);
    setTranslatedHtml(undefined);
    setTranslationFailures(NO_FAILURES);
    setShowTranslation(false);
  }

  // Aborting an in-flight request is external cleanup, so it stays an effect.
  // The cleanup runs both on document change and on unmount.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [documentChapter.id],
  );

  /**
   * Translates without being asked, in two cases: restoring a chapter the
   * reader already translated this session, and per-novel auto-translate.
   * Each runs at most once per chapter, language and provider; see
   * `attempted`. Only runs once the chapter's own text has loaded, since a
   * cache miss falls through to translating `originalHtml`.
   */
  useEffect(() => {
    if (
      !available ||
      !originalHtml ||
      originalMissing ||
      translatedHtml ||
      translating
    ) {
      return;
    }
    // Not an attempt: the reader can still refresh the chapter.
    if (isEmptyChapterHtml(originalHtml)) {
      return;
    }
    const chapterId = documentChapter.id;
    if (attempted.current.has(attemptKey(chapterId))) {
      return;
    }
    // Read inside the effect, not during render: an explicit per-chapter
    // choice wins over auto-translate, so a reader who toggled this chapter
    // back to the original is not immediately overridden.
    const toggledThisSession = sessionToggles.current.get(chapterId);
    // Without a usable provider only a saved translation can be shown, which
    // the reader has to ask for.
    if (!(toggledThisSession ?? (configured && autoTranslate))) {
      return;
    }
    void runTranslation(chapterId);
  }, [
    available,
    configured,
    originalHtml,
    originalMissing,
    translatedHtml,
    translating,
    autoTranslate,
    documentChapter.id,
    attemptKey,
    runTranslation,
  ]);

  /** The control reflects the chapter being read, not the document. */
  const readingDocument = activeChapter.id === documentChapter.id;
  const translationShown = readingDocument
    ? showTranslation || originalMissing
    : activeOriginalMissing;

  const retryOriginal = useCallback(
    async (chapter: ChapterInfo) => {
      const loaded = await loadChapter(chapter);
      if (
        loaded?.originalMissing &&
        activeChapterIdRef.current === chapter.id
      ) {
        showToast(getString('translation.originalNotLoaded'));
      }
    },
    [loadChapter],
  );

  const toggleTranslation = useCallback(() => {
    if (translating) {
      return;
    }
    if (!readingDocument) {
      // Infinite scrolling has moved the reader into an appended chapter.
      // Rebuild the document around it, as navigating to it would, and let
      // the session-restore effect translate it once its text has loaded. When
      // it already shows its translation, that tries the original again.
      sessionToggles.current.set(activeChapter.id, !activeOriginalMissing);
      attempted.current.delete(attemptKey(activeChapter.id));
      if (activeOriginalMissing) {
        void retryOriginal(activeChapter);
      } else {
        loadChapter(activeChapter);
      }
      return;
    }
    if (originalMissing) {
      // There is no original to go back to yet, so try to load it again.
      sessionToggles.current.set(documentChapter.id, false);
      setShowTranslation(false);
      void retryOriginal(documentChapter);
      return;
    }
    if (showTranslation) {
      setShowTranslation(false);
      sessionToggles.current.set(documentChapter.id, false);
      return;
    }
    // A partial result is only reused when nothing failed; otherwise turning
    // translation back on is the way to retry the chapter.
    if (translatedHtml && translationFailures.length === 0) {
      setShowTranslation(true);
      sessionToggles.current.set(documentChapter.id, true);
      return;
    }
    void runTranslation(documentChapter.id);
  }, [
    translating,
    readingDocument,
    activeChapter,
    activeOriginalMissing,
    attemptKey,
    loadChapter,
    retryOriginal,
    originalMissing,
    showTranslation,
    translatedHtml,
    translationFailures,
    documentChapter,
    runTranslation,
  ]);

  /**
   * Memoised as one object because it is spread into the chapter context.
   * `useChapter` goes to some length to keep that context referentially
   * stable — returning a fresh object here every render would undo it and
   * re-render the WebView, footer and drawer on every tick.
   */
  const translation: ChapterTranslation = useMemo(
    () => ({
      translationAvailable: available,
      showTranslation: translationShown,
      translating,
      translationFailures,
      toggleTranslation,
    }),
    [
      available,
      translationShown,
      translating,
      translationFailures,
      toggleTranslation,
    ],
  );

  return {
    translation,
    /** The HTML the reader document should be built from. */
    displayedHtml:
      showTranslation && translatedHtml ? translatedHtml : originalHtml,
  };
}
