import { ChapterOrderKey } from '@database/constants';
import {
  DisplayModes,
  LegacyLibraryFilter,
  LibraryFilters,
  LibrarySortOrder,
  resolveLibraryFilters,
} from '@screens/library/constants/constants';
import { TtsEngine, TtsVoice } from '@modules/nitro-tts';
import type { TtsControllerPosition } from '@screens/reader/utils/ttsControllerPosition';
import { useMMKVObject } from 'react-native-mmkv';
import { useEffect, useMemo } from 'react';
import { getMMKVObject } from '@utils/mmkv/mmkv';
import type { DateFormat } from '@utils/dateFormat';
import type { BackupOptions } from '@services/backup/options';
import type {
  AutomaticBackupInterval,
  AutomaticLibraryUpdateInterval,
} from '@services/backgroundTasks';

export const APP_SETTINGS = 'APP_SETTINGS';

/**
 * Cooldown applied between sequential chapter downloads when no override
 * is configured. Matches the historical hard-coded sleep so installs
 * upgrading from earlier builds keep the same behaviour.
 */
export const DEFAULT_CHAPTER_DOWNLOAD_COOLDOWN_MS = 1000;

/**
 * Resolve the cooldown without subscribing to changes. Safe to call from
 * background services and the headless task runner.
 */
export const getChapterDownloadCooldownMs = (): number => {
  const settings = getMMKVObject<AppSettings>(APP_SETTINGS);
  if (settings?.fastDownload) {
    return 0;
  }
  const ms = settings?.chapterDownloadCooldownMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0
    ? ms
    : DEFAULT_CHAPTER_DOWNLOAD_COOLDOWN_MS;
};
export const APP_LOCK_ON_LAUNCH_ONLY = -1;

/**
 * Whether a site check that needs the person (a Cloudflare challenge that
 * cannot pass by itself) is shown to them. Absent means on. Read without
 * subscribing so plugin fetches can call it.
 */
export const getSiteCheckPromptEnabled = (): boolean =>
  getMMKVObject<AppSettings>(APP_SETTINGS)?.siteCheckPrompt !== false;

export const BROWSE_SETTINGS = 'BROWSE_SETTINGS';
export const LIBRARY_SETTINGS = 'LIBRARY_SETTINGS';
export const CHAPTER_GENERAL_SETTINGS = 'CHAPTER_GENERAL_SETTINGS';
export const CHAPTER_READER_SETTINGS = 'CHAPTER_READER_SETTINGS';

export interface AppSettings {
  /**
   * General settings
   */

  incognitoMode: boolean;
  disableHapticFeedback: boolean;

  /**
   * Appearence settings
   */

  showHistoryTab: boolean;
  showUpdatesTab: boolean;
  showLabelsInNav: boolean;
  useFabForContinueReading: boolean;
  disableLoadingAnimations: boolean;
  reduceAppAnimations: boolean;
  ePaperOptimizations: boolean;
  ePaperPreviousSettings?: {
    disableLoadingAnimations: boolean;
    reduceAppAnimations: boolean;
    readerTheme: ReaderTheme;
    readerGeneral: Pick<
      ChapterGeneralSettings,
      | 'pageReader'
      | 'useVolumeButtons'
      | 'pageReaderDisableAnimation'
      | 'autoScroll'
    >;
  };
  dateFormat?: DateFormat;
  relativeTimestamps?: boolean;

  /**
   * Library settings
   */

  useLibraryFAB: boolean;

  /**
   * Update settings
   */

  smartUpdateSkipCompleted: boolean;
  smartUpdateSkipUnstarted: boolean;
  smartUpdateSkipWithUnread: boolean;
  smartUpdateSkipNotDue: boolean;
  automaticLibraryUpdateIntervalHours: AutomaticLibraryUpdateInterval;
  automaticBackupIntervalHours?: AutomaticBackupInterval;
  automaticBackupDirectoryUri?: string;
  automaticBackupDirectoryName?: string;
  automaticBackupOptions?: BackupOptions;
  lastAutomaticBackupAt?: number;
  updateLibraryOnLaunch: boolean;
  downloadNewChapters: boolean;
  refreshNovelMetadata: boolean;

  /**
   * Download settings
   */

  /** Cooldown between sequential chapter downloads in milliseconds. */
  chapterDownloadCooldownMs?: number;

  /** When true, skips the per-chapter cooldown for maximum download speed. */
  fastDownload: boolean;
  showPaginatedChaptersAsOneList?: boolean;

  /**
   * Novel settings
   */

  hideBackdrop: boolean;
  defaultChapterSort: ChapterOrderKey;

  /**
   * Time-tracking settings
   */
  /** Whether to actually enable time tracking */
  timeTrackingEnabled: boolean;
  /** The timeout after which to consider the user inactive and not track time */
  inactivityTimeoutMs?: number;

  /**
   * Security settings
   */
  /** Require device authentication (biometrics or screen lock) to open the app */
  appLockEnabled?: boolean;
  /**
   * How long the app may stay in the background before it locks again.
   * `0` locks as soon as it is left, `APP_LOCK_ON_LAUNCH_ONLY` only on launch.
   */
  appLockDelayMs?: number;
  /** Hide content in recent apps and block screenshots/screen recording */
  secureScreen?: boolean;

  /**
   * Networking settings
   */
  /** Show a site's check page when a plugin request is challenged */
  siteCheckPrompt?: boolean;
}

export interface BrowseSettings {
  showMyAnimeList: boolean;
  showAniList: boolean;
  globalSearchConcurrency?: number;
}

export interface LibrarySettings {
  /** User-selected category for newly added novels. */
  defaultCategoryId?: number;
  /** Prompt for categories whenever a novel is added to the library. */
  promptForCategoryOnAdd?: boolean;
  /** Last category viewed in the library. */
  lastUsedCategoryId?: number;
  globalUpdateExcludeCategoryIds?: number[];
  globalUpdateIncludeCategoryIds?: number[];
  upcomingExcludeCategoryIds?: number[];
  upcomingIncludeCategoryIds?: number[];
  sortOrder?: LibrarySortOrder;
  /** @deprecated Read through `filters`, which falls back to it. */
  filter?: LegacyLibraryFilter;
  filters?: LibraryFilters;
  /** Genre keys; see `getGenreKey`. */
  includedGenres?: string[];
  excludedGenres?: string[];
  showDownloadBadges?: boolean;
  showUnreadBadges?: boolean;
  showContinueReadingButton?: boolean;
  showNumberOfNovels?: boolean;
  displayMode?: DisplayModes;
  novelsPerRow?: number;
  incognitoMode?: boolean;
  downloadedOnlyMode?: boolean;
}

export interface GlobalUpdateCategoryFilters {
  excludedCategoryIds: number[];
  includedCategoryIds: number[];
}

export interface SmartUpdateFilters {
  skipCompleted: boolean;
  skipUnstarted: boolean;
  skipWithUnread: boolean;
}

const normalizeCategoryIds = (categoryIds?: number[]): number[] =>
  Array.from(
    new Set(
      (categoryIds ?? []).filter(
        categoryId => Number.isInteger(categoryId) && categoryId > 0,
      ),
    ),
  );

export const getGlobalUpdateCategoryFilters =
  (): GlobalUpdateCategoryFilters => {
    const settings = getMMKVObject<LibrarySettings>(LIBRARY_SETTINGS);

    return {
      excludedCategoryIds: normalizeCategoryIds(
        settings?.globalUpdateExcludeCategoryIds,
      ),
      includedCategoryIds: normalizeCategoryIds(
        settings?.globalUpdateIncludeCategoryIds,
      ),
    };
  };

export const getLibraryDefaultCategoryId = (): number | undefined => {
  const settings = getMMKVObject<LibrarySettings>(LIBRARY_SETTINGS);
  const categoryId = settings?.defaultCategoryId;

  return typeof categoryId === 'number' &&
    Number.isInteger(categoryId) &&
    categoryId > 2
    ? categoryId
    : undefined;
};

export interface ChapterGeneralSettings {
  keepScreenOn: boolean;
  fullScreenMode: boolean;
  pageReader: boolean;
  swipeGestures: boolean;
  showScrollPercentage: boolean;
  useVolumeButtons: boolean;
  volumeButtonsOffset: number | null;
  showBatteryAndTime: boolean;
  autoScroll: boolean;
  autoScrollInterval: number;
  autoScrollOffset: number | null;
  verticalSeekbar: boolean;
  removeExtraParagraphSpacing: boolean;
  bionicReading: boolean;
  tapToScroll: boolean;
  TTSEnable: boolean;
  invertVolumeButtons: boolean;
  pageReaderDisableAnimation: boolean;
  infiniteScroll: boolean;
  swipeChapterAtEdge?: boolean;
}

export interface ReaderTheme {
  backgroundColor: string;
  textColor: string;
}

export interface ChapterReaderSettings {
  theme: string;
  textColor: string;
  textSize: number;
  textAlign: string;
  padding: number;
  fontFamily: string;
  lineHeight: number;
  customCSS: string;
  customJS: string;
  customThemes: ReaderTheme[];
  tts?: {
    /** Android only: the selected engine, or the system default when absent. */
    engine?: TtsEngine;
    voice?: TtsVoice;
    rate?: number;
    pitch?: number;
    autoPageAdvance?: boolean;
    scrollToTop?: boolean;
    /**
     * Relocated floating TTS button position as viewport fractions.
     * Restored whenever a chapter opens; absent until the user first drags
     * the button, in which case the CSS default applies.
     */
    controllerPosition?: TtsControllerPosition;
  };
  epubLocation: string;
  epubUseAppTheme: boolean;
  epubUseCustomCSS: boolean;
  epubUseCustomJS: boolean;
  epubIncludeChapterNumber: boolean;
  /**
   * Custom code
   */
  replaceText: Record<string, string>;
  removeText: string[];
  codeSnippetsCSS: CodeSnippet[];
  codeSnippetsJS: CodeSnippet[];
}

type CodeSnippet = {
  name: string;
  code: string;
  lang: 'js' | 'css';
  active: boolean;
};

const initialAppSettings: AppSettings = {
  /**
   * General settings
   */

  incognitoMode: false,
  disableHapticFeedback: false,

  /**
   * Appearence settings
   */

  showHistoryTab: true,
  showUpdatesTab: true,
  showLabelsInNav: true,
  useFabForContinueReading: false,
  disableLoadingAnimations: false,
  reduceAppAnimations: false,
  ePaperOptimizations: false,
  dateFormat: 'default',
  relativeTimestamps: true,

  /**
   * Library settings
   */

  useLibraryFAB: false,

  /**
   * Update settings
   */

  smartUpdateSkipCompleted: false,
  smartUpdateSkipUnstarted: false,
  smartUpdateSkipWithUnread: false,
  smartUpdateSkipNotDue: false,
  automaticLibraryUpdateIntervalHours: 0,
  automaticBackupIntervalHours: 0,
  updateLibraryOnLaunch: false,
  downloadNewChapters: false,
  refreshNovelMetadata: false,
  fastDownload: false,
  showPaginatedChaptersAsOneList: false,

  /**
   * Novel settings
   */

  hideBackdrop: false,
  defaultChapterSort: 'positionAsc',

  /**
   * Time-tracking settings
   */
  timeTrackingEnabled: true,
  inactivityTimeoutMs: 5 * 60 * 1000, // 5 minutes

  /**
   * Security settings
   */
  appLockEnabled: false,
  appLockDelayMs: 0,
  secureScreen: false,
};

const initialBrowseSettings: BrowseSettings = {
  showMyAnimeList: true,
  showAniList: true,
  globalSearchConcurrency: 3,
};

export const initialChapterGeneralSettings: ChapterGeneralSettings = {
  keepScreenOn: true,
  fullScreenMode: true,
  pageReader: false,
  swipeGestures: false,
  showScrollPercentage: true,
  useVolumeButtons: false,
  volumeButtonsOffset: null,
  showBatteryAndTime: false,
  autoScroll: false,
  autoScrollInterval: 10,
  autoScrollOffset: null,
  verticalSeekbar: true,
  removeExtraParagraphSpacing: false,
  bionicReading: false,
  tapToScroll: false,
  TTSEnable: true,
  invertVolumeButtons: false,
  pageReaderDisableAnimation: false,
  infiniteScroll: false,
  swipeChapterAtEdge: false,
};

export const initialChapterReaderSettings: ChapterReaderSettings = {
  theme: '#292832',
  textColor: '#CCCCCC',
  textSize: 16,
  textAlign: 'left',
  padding: 16,
  fontFamily: '',
  lineHeight: 1.5,
  customCSS: '',
  customJS: '',
  customThemes: [],
  tts: {
    rate: 1,
    pitch: 1,
    autoPageAdvance: false,
    scrollToTop: true,
  },
  epubLocation: '',
  epubUseAppTheme: false,
  epubUseCustomCSS: false,
  epubUseCustomJS: false,
  epubIncludeChapterNumber: false,
  /**
   * Custom code
   */
  replaceText: {},
  removeText: [],
  codeSnippetsCSS: [],
  codeSnippetsJS: [],
};

export const useAppSettings = () => {
  const [appSettings = initialAppSettings, setSettings] =
    useMMKVObject<AppSettings>(APP_SETTINGS);

  const setAppSettings = (values: Partial<AppSettings>) =>
    setSettings(currentSettings => ({
      ...(currentSettings ?? initialAppSettings),
      ...values,
    }));

  return {
    ...appSettings,
    // Settings saved before time tracking existed lack this key, which would
    // read as "off". Backfill only this one: `inactivityTimeoutMs: undefined`
    // is a real value ("never"), so the other defaults must not be merged in.
    timeTrackingEnabled:
      appSettings.timeTrackingEnabled ?? initialAppSettings.timeTrackingEnabled,
    setAppSettings,
  };
};

export const useBrowseSettings = () => {
  const [browseSettings = initialBrowseSettings, setSettings] =
    useMMKVObject<BrowseSettings>(BROWSE_SETTINGS);

  const setBrowseSettings = (values: Partial<BrowseSettings>) =>
    setSettings({ ...browseSettings, ...values });

  return {
    ...browseSettings,
    setBrowseSettings,
  };
};

const defaultLibrarySettings: LibrarySettings = {
  promptForCategoryOnAdd: false,
  showNumberOfNovels: false,
  downloadedOnlyMode: false,
  incognitoMode: false,
  displayMode: DisplayModes.Comfortable,
  showDownloadBadges: true,
  showUnreadBadges: true,
  showContinueReadingButton: false,
  novelsPerRow: 3,
  sortOrder: LibrarySortOrder.DateAdded_DESC,
};

const useValueMemo = <T>(value: T): T => {
  const serialized = JSON.stringify(value);
  return useMemo(() => JSON.parse(serialized) as T, [serialized]);
};

export const useLibrarySettings = () => {
  const [librarySettings, setSettings] =
    useMMKVObject<LibrarySettings>(LIBRARY_SETTINGS);

  const setLibrarySettings = (value: Partial<LibrarySettings>) =>
    setSettings({ ...librarySettings, ...value });

  const filters = useValueMemo(
    resolveLibraryFilters(librarySettings?.filters, librarySettings?.filter),
  );
  const includedGenres = useValueMemo(librarySettings?.includedGenres ?? []);
  const excludedGenres = useValueMemo(librarySettings?.excludedGenres ?? []);

  return {
    ...{ ...defaultLibrarySettings, ...librarySettings },
    filters,
    includedGenres,
    excludedGenres,
    setLibrarySettings,
  };
};

export const useChapterGeneralSettings = () => {
  const [chapterGeneralSettings = initialChapterGeneralSettings, setSettings] =
    useMMKVObject<ChapterGeneralSettings>(CHAPTER_GENERAL_SETTINGS);

  const setChapterGeneralSettings = (values: Partial<ChapterGeneralSettings>) =>
    setSettings({ ...chapterGeneralSettings, ...values });

  return {
    ...chapterGeneralSettings,
    setChapterGeneralSettings,
  };
};

export const mergeChapterReaderSettings = (
  stored?: Partial<ChapterReaderSettings>,
): ChapterReaderSettings => ({
  ...initialChapterReaderSettings,
  ...stored,
  removeText: stored?.removeText ?? initialChapterReaderSettings.removeText,
  replaceText: stored?.replaceText ?? initialChapterReaderSettings.replaceText,
  tts: {
    ...initialChapterReaderSettings.tts,
    ...stored?.tts,
    // Explicitly ensure these defaults if undefined
    autoPageAdvance: stored?.tts?.autoPageAdvance ?? false,
    scrollToTop: stored?.tts?.scrollToTop ?? true,
    rate: stored?.tts?.rate ?? 1,
    pitch: stored?.tts?.pitch ?? 1,
  },
});

export const useChapterReaderSettings = () => {
  const [storedSettings = initialChapterReaderSettings, setSettings] =
    useMMKVObject<ChapterReaderSettings>(CHAPTER_READER_SETTINGS);

  // Ensure TTS settings have proper defaults (migration for existing users).
  // Memoized because several reader components read these settings, and a new
  // object on every render invalidates everything derived from them.
  const chapterReaderSettings = useMemo(
    () => mergeChapterReaderSettings(storedSettings),
    [storedSettings],
  );

  const setChapterReaderSettings = (values: Partial<ChapterReaderSettings>) =>
    setSettings({ ...chapterReaderSettings, ...values });

  const saveCustomReaderTheme = (theme: ReaderTheme) =>
    setSettings({
      ...chapterReaderSettings,
      customThemes: [theme, ...chapterReaderSettings.customThemes],
    });

  const deleteCustomReaderTheme = (theme: ReaderTheme) =>
    setSettings({
      ...chapterReaderSettings,
      customThemes: chapterReaderSettings.customThemes.filter(
        v =>
          !(
            v.backgroundColor === theme.backgroundColor &&
            v.textColor === theme.textColor
          ),
      ),
    });

  // Migrate old customCSS/customJS to new CodeSnippet arrays
  useEffect(() => {
    const css = storedSettings.customCSS?.trim();
    const js = storedSettings.customJS?.trim();
    if (css || js) {
      const migratedCSS: CodeSnippet[] = css
        ? [
            {
              name: 'Legacy CSS',
              code: css,
              lang: 'css' as const,
              active: storedSettings.epubUseCustomCSS,
            },
          ]
        : [];
      const migratedJS: CodeSnippet[] = js
        ? [
            {
              name: 'Legacy JS',
              code: js,
              lang: 'js' as const,
              active: storedSettings.epubUseCustomJS,
            },
          ]
        : [];
      setChapterReaderSettings({
        customCSS: '',
        customJS: '',
        codeSnippetsCSS: [
          ...migratedCSS,
          ...(storedSettings.codeSnippetsCSS ?? []),
        ],
        codeSnippetsJS: [
          ...migratedJS,
          ...(storedSettings.codeSnippetsJS ?? []),
        ],
      });
    }
    // oxlint-disable-next-line react/exhaustive-deps
  }, []);
  return {
    ...chapterReaderSettings,
    setChapterReaderSettings,
    saveCustomReaderTheme,
    deleteCustomReaderTheme,
  };
};
