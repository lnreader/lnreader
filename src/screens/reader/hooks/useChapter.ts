import {
  getChapter as getDbChapter,
  getChapterByPath,
  getChapterCount,
  getNextChapter,
  getPrevChapter,
  insertChapters,
} from '@database/queries/ChapterQueries';
import { insertHistory } from '@database/queries/HistoryQueries';
import { ChapterInfo, NovelInfo } from '@database/types';
import {
  useAppSettings,
  useChapterGeneralSettings,
  useLibrarySettings,
  useTrackedNovel,
  useTracker,
  useTranslateSettings,
} from '@hooks/persisted';
import { fetchChapter, fetchPage } from '@services/plugin/fetch';
import { NOVEL_STORAGE } from '@utils/Storages';
import {
  RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sanitizeChapterText } from '../utils/sanitizeChapterText';
import { markChapterRequest } from '../utils/readerShell';
import { parseChapterNumber } from '@utils/parseChapterNumber';
import WebView from 'react-native-webview';
import { useFullscreenMode } from '@hooks';
import { Dimensions } from 'react-native';
import { runWhenIdle } from '@utils/runWhenIdle';
import defaultTo from 'lodash-es/defaultTo';
import { showToast } from '@utils/showToast';
import { getString } from '@i18n/translations';
import NativeVolumeButtonListener from '@modules/native-volume-button-listener';
import NativeFile from '@modules/native-file';
import { useNovelActions, useNovelValue } from '@screens/novel/NovelContext';
import { recordNonFatalError } from '@services/crashLogs/recentErrors';
import useTimeTracking from './useTimeTracking';
import { useEventListener } from 'expo';
import { translateHtml, TranslateProviderConfig } from '@utils/translate';
import { repairCachedImages } from '@services/translate/chapterImages';
import {
  findCachedTranslation,
  hasTranslationFile,
  saveTranslationToCache,
  translationKey,
} from '@services/translate/translationCache';
import { getProviderApiKey } from '@hooks/persisted/useTranslateSettings';
import { GtxCooldownError } from '@services/translate/providers/gtxQueue';
import { backgroundTasks } from '@services/backgroundTasks/backgroundTasks';
import {
  isOffline,
  observeInternet,
} from '@services/backgroundTasks/connectivity';
import { useIsFocused } from '@react-navigation/native';

type AdjacentChapters = [
  nextChapter: ChapterInfo | undefined,
  prevChapter: ChapterInfo | undefined,
];

type ChapterContent = { html: string; offlineOriginal?: boolean };

/** Stable identity so resetting the adjacent chapters never renders twice. */
const NO_ADJACENT_CHAPTERS: AdjacentChapters = [undefined, undefined];

/**
 * The reader that turned the volume buttons on. A novel link leaves the reader
 * mounted under a second one, so a reader that goes away must not turn them
 * off for the reader that is in front again.
 */
let volumeButtonsOwner: object | null = null;

export default function useChapter(
  webViewRef: RefObject<WebView | null>,
  initialChapter: ChapterInfo,
  novel: NovelInfo,
) {
  const {
    setLastRead,
    markChapterRead,
    updateChapterProgress,
    increaseTimeSpent,
    chapterTextCache,
  } = useNovelActions();
  const novelSettings = useNovelValue('novelSettings');

  const [hidden, setHidden] = useState(true);
  /** The chapter being read. */
  const [chapter, setChapter] = useState(initialChapter);
  /**
   * The chapter the reader document was built for. It only differs from
   * `chapter` once infinite scrolling has carried the reader into a chapter
   * appended below it.
   */
  const [documentChapter, setDocumentChapter] = useState(initialChapter);
  const [loading, setLoading] = useState(true);
  const [chapterText, setChapterText] = useState('');
  const [offlineLoad, setOfflineLoad] = useState<number>();
  const [retryNextPage, setRetryNextPage] = useState<() => void>();

  const {
    translateEnabled,
    downloadNextTranslation = false,
    translateTargetLanguage,
    translateProvider,
    deeplPlan,
    microsoftRegion,
  } = useTranslateSettings();

  const [[nextChapter, prevChapter], setAdjacentChapter] =
    useState<AdjacentChapters>(NO_ADJACENT_CHAPTERS);
  const {
    autoScroll,
    autoScrollInterval,
    autoScrollOffset,
    useVolumeButtons,
    volumeButtonsOffset,
    pageReader,
    invertVolumeButtons,
  } = useChapterGeneralSettings();
  const { incognitoMode } = useLibrarySettings();
  const { timeTrackingEnabled, inactivityTimeoutMs } = useAppSettings();
  const [error, setError] = useState<string>();
  const { tracker } = useTracker();
  const { trackedNovel, updateAllTrackedNovels } = useTrackedNovel(novel.id);
  // False while a linked novel covers the reader.
  const isFocused = useIsFocused();

  const { onUserInteraction, isTTSReadingRef } = useTimeTracking(
    chapter.id,
    incognitoMode || false,
    inactivityTimeoutMs,
    timeTrackingEnabled,
    increaseTimeSpent,
    isFocused,
  );

  /**
   * Mirrors of state that async work reads. Keeping them in refs is what makes
   * `getChapter` & friends referentially stable: an unstable `getChapter` would
   * invalidate the whole ChapterContext value on every chapter change and
   * re-render the appbar, footer, drawer and WebView with it.
   */
  const chapterRef = useRef(chapter);
  const adjacentChapterRef = useRef<AdjacentChapters>(NO_ADJACENT_CHAPTERS);
  const excludedScanlatorsRef = useRef(novelSettings?.excludedScanlators);
  const hiddenRef = useRef(hidden);
  const { setImmersiveMode, showStatusAndNavBar } =
    useFullscreenMode(hiddenRef);
  /** Increments on every load so a superseded load can never publish state. */
  const loadIdRef = useRef(0);
  /** Increments on every adjacent lookup so only the latest one publishes. */
  const adjacentRequestIdRef = useRef(0);
  /** Every chapter in the reader document, by id. */
  const documentChaptersRef = useRef(new Map<number, ChapterInfo>());
  const documentHtmlRef = useRef(new Map<number, ChapterContent>());

  useEffect(() => {
    // Progress saved since `chapter` was set lives only on the ref.
    if (chapterRef.current.id !== chapter.id) {
      chapterRef.current = chapter;
    }
  }, [chapter]);

  useEffect(() => {
    excludedScanlatorsRef.current = novelSettings?.excludedScanlators;
  }, [novelSettings?.excludedScanlators]);

  useEffect(() => {
    hiddenRef.current = hidden;
  }, [hidden]);

  const volumeButtonOffset = defaultTo(
    volumeButtonsOffset,
    Math.round(Dimensions.get('window').height * 0.75),
  );

  const turnPage = (direction: -1 | 1) => {
    // Every mounted reader gets the key events.
    if (!isFocused) {
      return;
    }
    webViewRef.current?.injectJavaScript(
      pageReader
        ? `(()=>{
            if (window.pageReader) {
              window.pageReader.movePage((window.pageReader.page?.val ?? 0) ${
                direction > 0 ? '+' : '-'
              } 1);
            }
          })()`
        : `(()=>{
            window.scrollBy({top: ${
              volumeButtonOffset * direction
            }, behavior: window.reader?.scrollBehavior?.() ?? 'smooth'});
          })()`,
    );
  };

  useEventListener(NativeVolumeButtonListener, 'VolumeUp', () => {
    turnPage(invertVolumeButtons ? 1 : -1);
  });
  useEventListener(NativeVolumeButtonListener, 'VolumeDown', () => {
    turnPage(invertVolumeButtons ? -1 : 1);
  });
  useEventListener(NativeVolumeButtonListener, 'PageUp', () => {
    turnPage(-1);
  });
  useEventListener(NativeVolumeButtonListener, 'PageDown', () => {
    turnPage(1);
  });

  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const owner = {};
    volumeButtonsOwner = owner;
    NativeVolumeButtonListener.setActive(useVolumeButtons);
    return () => {
      if (volumeButtonsOwner === owner) {
        volumeButtonsOwner = null;
        NativeVolumeButtonListener.setActive(false);
      }
    };
  }, [isFocused, useVolumeButtons]);

  /**
   * Reads the chapter from local storage, falling back to the plugin when it
   * is not downloaded. A single `readFile` doubles as the existence check to
   * save a native round trip on the critical path of a downloaded chapter.
   */
  const loadChapterText = useCallback(
    async (chap: ChapterInfo) => {
      const filePath = `${NOVEL_STORAGE}/${novel.pluginId}/${chap.novelId}/${chap.id}/index.html`;
      try {
        return await NativeFile.readFile(filePath);
      } catch {
        return await fetchChapter(novel.pluginId, chap.path);
      }
    },
    [novel.pluginId],
  );

  /**
   * Returns render-ready (sanitized) chapter HTML, reusing the novel-scoped
   * cache. Sanitizing before caching keeps `sanitize-html` – which is the most
   * expensive synchronous step of a chapter load – off the critical path for
   * prefetched chapters. In-flight loads are cached as promises so the same
   * chapter is never loaded twice concurrently.
   */
  const loadChapterHtml = useCallback(
    (chap: ChapterInfo): string | Promise<string> => {
      const cached = chapterTextCache.read(chap.id);
      if (cached) {
        return cached;
      }

      const pending = loadChapterText(chap).then(text => {
        const sanitized = sanitizeChapterText(
          novel.pluginId,
          novel.name,
          chap.name,
          text,
        );
        if (!text.trim() && chapterTextCache.read(chap.id) === pending) {
          chapterTextCache.remove(chap.id);
        }
        return sanitized;
      });
      chapterTextCache.write(chap.id, pending);
      // Never keep a failed load in the cache, otherwise a retry would
      // resolve instantly with the same failure. Guard by promise identity so
      // a late-failing speculative load never evicts a newer load for the same ID.
      pending.catch(() => {
        if (chapterTextCache.read(chap.id) === pending) {
          chapterTextCache.remove(chap.id);
        }
      });

      return pending;
    },
    [chapterTextCache, loadChapterText, novel.name, novel.pluginId],
  );

  const getTranslationKey = useCallback(
    (chapterId: number) =>
      translationKey({ id: novel.id, pluginId: novel.pluginId }, chapterId, {
        translateTargetLanguage,
        translateProvider,
      }),
    [novel.id, novel.pluginId, translateTargetLanguage, translateProvider],
  );

  const readAhead =
    translateEnabled && downloadNextTranslation && !incognitoMode;
  useEffect(() => {
    if (!nextChapter || !isFocused || loading || error) return;
    const loadId = loadIdRef.current;
    let cancelled = false;
    const isStale = () =>
      cancelled ||
      loadId !== loadIdRef.current ||
      nextChapter !== adjacentChapterRef.current[0];
    const prefetch = async () => {
      if (isStale()) return;
      if (readAhead) {
        // A validated dual file already contains both texts, even if the
        // original has since been removed. Don't fetch it again.
        if (await findCachedTranslation(getTranslationKey(nextChapter.id))) {
          return;
        }
        if (!isStale()) {
          await backgroundTasks.enqueueNextTranslation(novel, nextChapter);
        }
        return;
      }
      if (chapterTextCache.read(nextChapter.id)) return;
      if (
        translateEnabled &&
        (await hasTranslationFile(getTranslationKey(nextChapter.id)))
      ) {
        return;
      }
      if (!isStale()) await loadChapterHtml(nextChapter);
    };
    const cancelIdle = runWhenIdle(() => {
      void prefetch().catch(() => {});
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [
    chapterTextCache,
    error,
    getTranslationKey,
    isFocused,
    loadChapterHtml,
    loading,
    nextChapter,
    novel,
    readAhead,
    translateEnabled,
  ]);

  /**
   * Materialises the first/last chapter of an adjacent source page, fetching
   * that page from the plugin when it is not in the database yet.
   */
  const loadPageBoundaryChapter = useCallback(
    async (
      chap: ChapterInfo,
      page: string,
      direction: 'NEXT' | 'PREV',
      excludedScanlators: string[],
    ) => {
      const count = await getChapterCount(chap.novelId, page);
      if (count === 0) {
        const sourcePage = await fetchPage(novel.pluginId, novel.path, page);
        await insertChapters(
          chap.novelId,
          sourcePage.chapters.map(ch => ({ ...ch, page })),
        );
      }
      const query = direction === 'NEXT' ? getNextChapter : getPrevChapter;
      return query(
        chap.novelId,
        chap.position!,
        chap.page ?? '',
        excludedScanlators,
      );
    },
    [novel.path, novel.pluginId],
  );

  /** Pulls in the next source page when `chap` is the last of its page. */
  const loadNextPageChapter = useCallback(
    (chap: ChapterInfo, excludedScanlators: string[]) => {
      const totalPages = novel.totalPages ?? 0;
      const currentPage = Number(chap.page);
      if (totalPages > 0 && currentPage < totalPages) {
        return loadPageBoundaryChapter(
          chap,
          String(currentPage + 1),
          'NEXT',
          excludedScanlators,
        );
      }
      return Promise.resolve(undefined);
    },
    [loadPageBoundaryChapter, novel.totalPages],
  );

  /**
   * Resolves the neighbouring chapters *after* the current one is on screen.
   * These queries (and the page-boundary fetch above, which can hit the
   * network) used to gate the first paint even for downloaded chapters.
   */
  const resolveAdjacentChapters = useCallback(
    async (chap: ChapterInfo) => {
      const excludedScanlators = excludedScanlatorsRef.current || [];
      const loadId = loadIdRef.current;
      const requestId = ++adjacentRequestIdRef.current;
      const isStale = () =>
        loadId !== loadIdRef.current ||
        requestId !== adjacentRequestIdRef.current;
      const publish = (adjacent: AdjacentChapters) => {
        adjacentChapterRef.current = adjacent;
        setAdjacentChapter(adjacent);
      };
      publish(NO_ADJACENT_CHAPTERS);
      setRetryNextPage(undefined);

      // A slow or failed previous-page lookup cannot hold back Next Chapter.
      const resolve = async (direction: 'NEXT' | 'PREV') => {
        const forward = direction === 'NEXT';
        const query = forward ? getNextChapter : getPrevChapter;
        let neighbour = await query(
          chap.novelId,
          chap.position!,
          chap.page ?? '',
          excludedScanlators,
        );
        if (isStale()) return;
        if (!neighbour && forward) {
          try {
            neighbour = await loadNextPageChapter(chap, excludedScanlators);
          } catch {
            if ((await isOffline()) && !isStale()) {
              setRetryNextPage(() => () => {
                if (!isStale()) void resolve('NEXT').catch(() => {});
              });
            }
            return;
          }
        } else if (!neighbour && Number(chap.page) > 1) {
          neighbour = await loadPageBoundaryChapter(
            chap,
            String(Number(chap.page) - 1),
            'PREV',
            excludedScanlators,
          );
        }
        if (isStale() || !neighbour) return;
        const [next, prev] = adjacentChapterRef.current;
        publish(forward ? [neighbour, prev] : [next, neighbour]);
      };
      // Either lookup may fail independently while the chapter remains readable.
      await Promise.allSettled([resolve('NEXT'), resolve('PREV')]);
    },
    [loadNextPageChapter, loadPageBoundaryChapter],
  );

  // A cached chapter needs no reload. Only the next page of the chapter
  // list may be missing, so preserve the current text and previous button.
  useEffect(() => {
    if (
      !isFocused ||
      !readAhead ||
      !retryNextPage ||
      offlineLoad !== undefined
    ) {
      return;
    }
    let started = false;
    return observeInternet(available => {
      if (!available || started) return;
      started = true;
      setRetryNextPage(undefined);
      retryNextPage();
    });
  }, [isFocused, readAhead, retryNextPage, offlineLoad]);

  const isChapterForNovel = useCallback(
    (row: ChapterInfo | undefined, expectedPath: string): row is ChapterInfo =>
      Boolean(row && row.novelId === novel.id && row.path === expectedPath),
    [novel.id],
  );

  const translationRequest = useRef<AbortController | null>(null);
  const initialLoadRef = useRef(false);
  useEffect(
    () => () => {
      initialLoadRef.current = false;
      loadIdRef.current++;
      translationRequest.current?.abort();
    },
    [],
  );

  const translateChapter = useCallback(
    async (
      chap: ChapterInfo,
      signal?: AbortSignal,
    ): Promise<ChapterContent> => {
      if (!translateEnabled) return { html: await loadChapterHtml(chap) };
      const key = getTranslationKey(chap.id);
      // Dual HTML contains both texts. It can be read even if the original
      // was never downloaded and the source is unreachable.
      const cached = await findCachedTranslation(key);
      if (signal?.aborted) return { html: '' };
      if (cached) {
        const safe = sanitizeChapterText(
          novel.pluginId,
          novel.name,
          chap.name,
          cached.html,
          true,
        );
        const html = await repairCachedImages(
          safe,
          `${NOVEL_STORAGE}/${novel.pluginId}/${novel.id}/${chap.id}/index.html`,
          novel.pluginId === 'local',
        );
        return { html };
      }
      const html = await loadChapterHtml(chap);
      if (await isOffline()) return { html, offlineOriginal: true };
      if (signal?.aborted) return { html };
      try {
        const providerId = translateProvider ?? 'gtx';
        const apiKey = getProviderApiKey(providerId);
        const extra: Record<string, string> = {};
        if (providerId === 'deepl') {
          extra.plan = deeplPlan ?? 'free';
        } else if (providerId === 'microsoft' && microsoftRegion) {
          extra.region = microsoftRegion;
        }
        const providerConfig: TranslateProviderConfig = {
          providerId,
          apiKey,
          extra,
          signal,
        };
        const finalText = await translateHtml(
          html,
          translateTargetLanguage,
          providerConfig,
        );
        if (signal?.aborted) return { html };
        try {
          await saveTranslationToCache(key, finalText);
        } catch {
          showToast(getString('translation.saveFailed'));
        }
        return { html: finalText };
      } catch (failure) {
        if (
          !signal?.aborted &&
          !(failure instanceof GtxCooldownError) &&
          (await isOffline())
        ) {
          return { html, offlineOriginal: true };
        }
        if (!signal?.aborted) {
          showToast(
            failure instanceof GtxCooldownError
              ? getString('translation.googlePaused', {
                  time: new Date(failure.retryAt).toLocaleString(),
                })
              : getString('translation.failed'),
          );
        }
        return { html };
      }
    },
    [
      getTranslationKey,
      loadChapterHtml,
      novel.id,
      novel.pluginId,
      novel.name,
      translateEnabled,
      translateTargetLanguage,
      translateProvider,
      deeplPlan,
      microsoftRegion,
    ],
  );

  const getChapter = useCallback(
    async (navChapter?: ChapterInfo, canCommit?: () => boolean) => {
      const loadId = ++loadIdRef.current;
      translationRequest.current?.abort();
      const controller = translateEnabled ? new AbortController() : null;
      translationRequest.current = controller;
      const isStale = () => loadId !== loadIdRef.current;
      const requested = navChapter ?? chapterRef.current;
      const refreshingActive = navChapter === chapterRef.current;
      markChapterRequest();

      try {
        // Start original-only reads immediately. For translation, resolve the
        // database identity before looking up either text so a stale route ID
        // failing offline never masks a downloaded chapter under its new ID.
        const hadCachedRequested =
          chapterTextCache.read(requested.id) !== undefined;
        const htmlPromise = translateEnabled
          ? undefined
          : loadChapterHtml(requested);
        if (htmlPromise && typeof htmlPromise !== 'string') {
          htmlPromise.catch(() => {});
        }
        const dbChapterById = navChapter
          ? undefined
          : await getDbChapter(requested.id);
        if (isStale() || canCommit?.() === false) {
          return;
        }

        // Guard against stale MMKV chapter IDs colliding with another novel's
        // autoincrement ID after a backup restore.
        const dbChapter = isChapterForNovel(dbChapterById, requested.path)
          ? dbChapterById
          : !navChapter && requested.path
            ? await getChapterByPath(novel.id, requested.path)
            : undefined;
        if (isStale() || canCommit?.() === false) {
          return;
        }

        const identityChanged = Boolean(
          dbChapter &&
          (dbChapter.id !== requested.id ||
            dbChapter.novelId !== requested.novelId),
        );
        if (identityChanged && !hadCachedRequested) {
          chapterTextCache.remove(requested.id);
        }

        let chap = dbChapter ?? requested;
        const content: ChapterContent = translateEnabled
          ? await translateChapter(chap, controller?.signal)
          : {
              html: identityChanged
                ? await loadChapterHtml(chap)
                : await htmlPromise!,
            };
        if (isStale() || canCommit?.() === false) return;

        // A reconnect can take several seconds. Keep any reading progress
        // made while the translation request was in flight.
        if (refreshingActive && chap.id === chapterRef.current.id) {
          chap = chapterRef.current;
        }
        documentChaptersRef.current = new Map([[chap.id, chap]]);
        documentHtmlRef.current = new Map([[chap.id, content]]);
        const { html, offlineOriginal } = content;
        if (offlineOriginal) showToast(getString('translation.retryReading'));
        setOfflineLoad(offlineOriginal ? loadId : undefined);
        chapterRef.current = chap;
        setChapter(chap);
        setDocumentChapter(chap);
        setChapterText(html);

        setLoading(false);

        void resolveAdjacentChapters(chap);
        return { chapter: chap, html };
      } catch (e: any) {
        if (isStale() || canCommit?.() === false) {
          return;
        }
        recordNonFatalError('reader.loadChapter', e);
        setError(e.message);
        setLoading(false);
        return undefined;
      }
    },
    [
      chapterTextCache,
      isChapterForNovel,
      loadChapterHtml,
      novel.id,
      resolveAdjacentChapters,
      translateChapter,
      translateEnabled,
    ],
  );

  const searchChapterText = useCallback(
    (text: string) => {
      webViewRef.current?.injectJavaScript(
        `window.readerSearch?.search(${JSON.stringify(text)}); true;`,
      );
    },
    [webViewRef],
  );

  const clearChapterSearch = useCallback(() => {
    webViewRef.current?.injectJavaScript('window.readerSearch?.clear(); true;');
  }, [webViewRef]);

  const navigateChapterSearch = useCallback(
    (direction: 'NEXT' | 'PREV', text: string) => {
      const method = direction === 'NEXT' ? 'next' : 'previous';
      webViewRef.current?.injectJavaScript(
        `window.readerSearch?.${method}(${JSON.stringify(text)}); true;`,
      );
    },
    [webViewRef],
  );

  useEffect(() => {
    if (!autoScroll || !isFocused) {
      return undefined;
    }

    const scrollInterval = setInterval(() => {
      webViewRef.current?.injectJavaScript(`(()=>{
        window.scrollBy({top:${defaultTo(
          autoScrollOffset,
          Dimensions.get('window').height,
        )},behavior:window.reader?.scrollBehavior?.() ?? 'smooth'})
      })()`);
    }, autoScrollInterval * 1000);

    return () => clearInterval(scrollInterval);
  }, [autoScroll, autoScrollInterval, autoScrollOffset, isFocused, webViewRef]);

  const updateTracker = useCallback(
    (chapterName: string) => {
      const chapterNumber = parseChapterNumber(novel.name, chapterName);
      if (tracker && trackedNovel && chapterNumber > trackedNovel.progress) {
        updateAllTrackedNovels({ progress: chapterNumber });
      }
    },
    [novel.name, trackedNovel, tracker, updateAllTrackedNovels],
  );

  const markedReadRef = useRef<number | undefined>(undefined);
  /**
   * `chapterId` names the chapter the progress belongs to, which is not
   * necessarily the current one: infinite scrolling reports a chapter as read
   * as the reader scrolls out of it.
   */
  const saveProgress = useCallback(
    (percentage: number, chapterId?: number) => {
      const target =
        chapterId === undefined
          ? chapterRef.current
          : documentChaptersRef.current.get(chapterId);
      // Unknown ids come from a document that has since been replaced.
      if (!target) {
        return;
      }
      const progress = percentage > 100 ? 100 : percentage;
      // The latest position, even after scrolling back and in incognito mode:
      // a rebuilt reader document restores where the reader actually is.
      const updated = { ...target, progress };
      documentChaptersRef.current.set(updated.id, updated);
      if (chapterRef.current.id === updated.id) {
        chapterRef.current = updated;
      }
      if (incognitoMode) {
        return;
      }
      updateChapterProgress(target.id, progress);

      // Progress is reported repeatedly while reading the end of a chapter;
      // marking it read (and pushing it to the tracker, which is a network
      // call) only has to happen once.
      if (percentage >= 97 && markedReadRef.current !== target.id) {
        // a relative number
        markedReadRef.current = target.id;
        markChapterRead(target.id);
        updateTracker(target.name);
      }
    },
    [incognitoMode, markChapterRead, updateChapterProgress, updateTracker],
  );

  /**
   * Makes a chapter that infinite scrolling appended to the document the
   * current one, without reloading the document.
   */
  const activateChapter = useCallback(
    (chapterId: number) => {
      const chap = documentChaptersRef.current.get(chapterId);
      if (!chap || chap.id === chapterRef.current.id) {
        return;
      }
      chapterRef.current = chap;
      setOfflineLoad(
        documentHtmlRef.current.get(chap.id)?.offlineOriginal
          ? loadIdRef.current
          : undefined,
      );
      setChapter(chap);
      void resolveAdjacentChapters(chap);
    },
    [resolveAdjacentChapters],
  );

  /**
   * Loads the chapter after `chapterId` for infinite scrolling, resolving to
   * `null` when there is none.
   */
  const loadChapterAfter = useCallback(
    async (chapterId: number) => {
      const documentChapters = documentChaptersRef.current;
      const signal = translationRequest.current?.signal;
      const after = documentChapters.get(chapterId);
      if (!after) {
        throw new Error(`Chapter ${chapterId} is not in the reader`);
      }
      const excludedScanlators = excludedScanlatorsRef.current || [];
      const next =
        (await getNextChapter(
          after.novelId,
          after.position!,
          after.page ?? '',
          excludedScanlators,
        )) ?? (await loadNextPageChapter(after, excludedScanlators));
      if (!next) {
        return null;
      }
      const content = await translateChapter(next, signal);
      if (signal?.aborted || documentChapters !== documentChaptersRef.current) {
        return null;
      }
      documentChapters.set(next.id, next);
      documentHtmlRef.current.set(next.id, content);
      return { chapter: next, html: content.html };
    },
    [loadNextPageChapter, translateChapter],
  );

  /**
   * What a rebuilt reader document must be made of: the chapter being read,
   * at the progress reached so far, rather than the chapter it was first
   * built for.
   */
  const getRebuildTarget = useCallback(() => {
    const active = chapterRef.current;
    const html = documentHtmlRef.current.get(active.id)?.html;
    return html === undefined ? undefined : { chapter: active, html };
  }, []);

  /**
   * Forgets the chapters infinite scrolling has dropped from the reader
   * document, so a long session does not keep every chapter it went through.
   */
  const dropChapters = useCallback((chapterIds: number[]) => {
    for (const id of chapterIds) {
      if (id !== chapterRef.current.id) {
        documentChaptersRef.current.delete(id);
        documentHtmlRef.current.delete(id);
      }
    }
  }, []);

  const hideHeader = useCallback(() => {
    const nextHidden = !hiddenRef.current;
    // Updated here as well as in the effect below so two taps within the same
    // tick cannot both read the pre-toggle value.
    hiddenRef.current = nextHidden;
    webViewRef.current?.injectJavaScript(
      `reader.hidden.val = ${nextHidden ? 'true' : 'false'}`,
    );
    if (nextHidden) {
      setImmersiveMode();
    } else {
      showStatusAndNavBar();
    }
    setHidden(nextHidden);
  }, [setImmersiveMode, showStatusAndNavBar, webViewRef]);

  const navigateChapter = useCallback(
    async (position: 'NEXT' | 'PREV', canCommit?: () => boolean) => {
      const [next, prev] = adjacentChapterRef.current;
      const navChapter = position === 'NEXT' ? next : prev;

      if (navChapter) {
        return await getChapter(navChapter, canCommit);
      } else {
        showToast(
          position === 'NEXT'
            ? getString('readerScreen.noNextChapter')
            : getString('readerScreen.noPreviousChapter'),
        );
        return undefined;
      }
    },
    [getChapter],
  );

  // Keep the history/last-read entry up to date, off the critical path of the
  // chapter load: neither write is needed to render the chapter.
  useEffect(() => {
    if (incognitoMode) {
      return undefined;
    }

    const chapterId = chapter.id;
    const chapterPath = chapter.path;
    let started = false;
    const recordHistory = async (markReadTime: boolean) => {
      const existing = await getDbChapter(chapterId);
      if (!isChapterForNovel(existing, chapterPath)) {
        return;
      }
      if (markReadTime) {
        await insertHistory(chapterId);
        const updated = await getDbChapter(chapterId);
        if (isChapterForNovel(updated, chapterPath)) {
          setLastRead(updated);
        }
      } else {
        setLastRead(existing);
      }
    };
    const cancel = runWhenIdle(() => {
      started = true;
      void recordHistory(true);
    });

    return () => {
      cancel();
      void recordHistory(!started);
    };
  }, [chapter.id, chapter.path, incognitoMode, isChapterForNovel, setLastRead]);

  useEffect(() => {
    if (initialLoadRef.current) {
      return;
    }
    initialLoadRef.current = true;
    getChapter();
  }, [getChapter]);

  // Appearance changes are handled by the WebView. Only reload chapter content when translation inputs change.
  const previousTranslation = useRef(translateChapter);
  useEffect(() => {
    if (previousTranslation.current !== translateChapter) {
      previousTranslation.current = translateChapter;
      void getChapter();
    }
  }, [getChapter, translateChapter]);

  const refetch = useCallback(() => {
    chapterTextCache.remove(chapterRef.current.id);
    setLoading(true);
    setError('');
    getChapter();
  }, [chapterTextCache, getChapter]);

  // Only retry the chapter still being read. Use its live progress, including
  // when infinite scrolling has moved into a different chapter.
  useEffect(() => {
    if (!isFocused || !translateEnabled || offlineLoad === undefined) {
      return;
    }
    return observeInternet(available => {
      if (
        available &&
        offlineLoad === loadIdRef.current &&
        chapter.id === chapterRef.current.id
      ) {
        void getChapter(
          chapterRef.current,
          () => chapterRef.current.id === chapter.id,
        );
      }
    });
  }, [chapter.id, offlineLoad, isFocused, translateEnabled, getChapter]);

  /**
   * Everything except `hidden`, which toggles on every tap on the page. Keeping
   * it out of this object is what lets the WebView, the drawer and the searchbar
   * skip re-rendering when the reader UI is shown or hidden.
   */
  const chapterContext = useMemo(
    () => ({
      chapter,
      nextChapter,
      readAhead,
      prevChapter,
      error,
      loading,
      chapterText,
      documentChapter,
      hiddenRef,
      setHidden,
      saveProgress,
      activateChapter,
      loadChapterAfter,
      getRebuildTarget,
      dropChapters,
      hideHeader,
      navigateChapter,
      navigateChapterSearch,
      searchChapterText,
      clearChapterSearch,
      refetch,
      setChapter,
      setLoading,
      getChapter,
      onUserInteraction,
      isTTSReadingRef,
    }),
    [
      chapter,
      nextChapter,
      readAhead,
      prevChapter,
      error,
      loading,
      chapterText,
      documentChapter,
      saveProgress,
      activateChapter,
      loadChapterAfter,
      getRebuildTarget,
      dropChapters,
      hideHeader,
      navigateChapter,
      navigateChapterSearch,
      searchChapterText,
      clearChapterSearch,
      refetch,
      getChapter,
      onUserInteraction,
      isTTSReadingRef,
    ],
  );

  return { hidden, chapterContext };
}
