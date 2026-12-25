/**
 * In-app chapter translation.
 *
 * Public surface of the translation service. See
 * `docs/specs/chapter-translation.md` for the design this implements.
 */
export * from './types';
export {
  DEFAULT_CHUNK_SIZE,
  DEFAULT_REQUEST_DELAY_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  DEFAULT_MAX_PARALLEL_TRANSLATIONS,
  MAX_PARALLEL_TRANSLATIONS,
  MIN_PARALLEL_TRANSLATIONS,
  clampChunkSize,
  clampParallelTranslations,
  splitIntoChunks,
  type TranslationChunk,
} from './chunking';
export { segmentHtml, type SegmentedDocument } from './htmlSegments';
export {
  TARGET_LANGUAGES,
  languageLabel,
  type TranslationLanguage,
} from './languages';
export {
  identifySourceLanguage,
  missingModels,
  missingModelsMessage,
} from './onDeviceModels';
export { configForOrigin, translationProblem } from './readiness';
export {
  chapterFolderPath,
  deleteAllTranslations,
  deleteTranslatedChapter,
  hasSavedTranslation,
  hasTranslatedChapter,
  isTranslationFile,
  readSavedTranslation,
  readTranslatedChapter,
  translatedChapterPath,
  translationFileName,
  writeTranslatedChapter,
  type ChapterLocation,
} from './storage';
export { listSavedTranslations } from './savedTranslations';
export { deleteApiKey, getApiKey, hasApiKey, setApiKey } from './secureStorage';
export {
  TRANSLATION_PROVIDER_IDS,
  getDefaultConfig,
  getTranslationProvider,
  isLocalProvider,
  fillHttpTemplate,
  languageDisplayName,
  resolveJsonPath,
} from './providers';
export {
  TEST_PHRASE,
  testProvider,
  type TestProviderResult,
} from './testProvider';
export {
  translateChapter,
  translateChapterHtml,
  type ChunkFailure,
  type TranslateChapterOptions,
  type TranslateChapterResult,
} from './translateChapter';
