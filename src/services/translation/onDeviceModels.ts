/** Which on-device models exist, which are missing, and what to tell the user. */
import NativeTranslator from '@modules/native-translator';
import { getString } from '@i18n/translations';

import { languageLabel } from './languages';
import { TranslationError } from './types';

/** `und` is what the engine answers when it can't tell. */
const UNKNOWN_LANGUAGE = 'und';

/**
 * Language identification reports script variants such as `zh-Latn`, which
 * models don't have, and calls Filipino `fil` where the models call it `tl`.
 */
const modelLanguage = (code: string) => {
  const language = code.split('-')[0];
  return language === 'fil' ? 'tl' : language;
};

const detectLanguage = async (text: string) =>
  modelLanguage(await NativeTranslator.identifyLanguage(text));

const requireTranslatable = (language: string): string => {
  if (language === UNKNOWN_LANGUAGE) {
    throw new TranslationError(
      'config',
      getString('onDeviceTranslation.languageNotRecognised'),
    );
  }
  if (!NativeTranslator.getSupportedLanguages().includes(language)) {
    throw new TranslationError(
      'config',
      getString('onDeviceTranslation.languageNotSupported', {
        language: languageLabel(language),
      }),
    );
  }
  return language;
};

export const identifySourceLanguage = async (text: string): Promise<string> =>
  requireTranslatable(await detectLanguage(text));

/** One translator's note must not decide the language of a whole chapter. */
const SAMPLED_PARAGRAPHS = 5;

/**
 * The engine reads only the first 200 characters it is given, so each of the
 * longest paragraphs is identified by itself and the commonest answer wins. A
 * tie goes to the longer paragraph.
 */
export const identifyChapterLanguage = async (
  paragraphs: readonly string[],
): Promise<string> => {
  const longest = [...paragraphs]
    .sort((a, b) => b.length - a.length)
    .slice(0, SAMPLED_PARAGRAPHS);
  const votes = new Map<string, number>();
  for (const language of await Promise.all(longest.map(detectLanguage))) {
    if (language !== UNKNOWN_LANGUAGE) {
      votes.set(language, (votes.get(language) ?? 0) + 1);
    }
  }
  const [winner] = [...votes].sort((a, b) => b[1] - a[1]);
  return requireTranslatable(winner?.[0] ?? UNKNOWN_LANGUAGE);
};

/** Languages among `languages` whose model still has to be downloaded. */
export const missingModels = async (
  ...languages: string[]
): Promise<string[]> => {
  const downloaded = new Set(await NativeTranslator.getDownloadedModels());
  return [...new Set(languages.map(modelLanguage))].filter(
    language => !downloaded.has(language),
  );
};

export const missingModelsMessage = (languages: string[]): string =>
  getString('onDeviceTranslation.modelsMissing', {
    languages: languages.map(languageLabel).join(', '),
  });
