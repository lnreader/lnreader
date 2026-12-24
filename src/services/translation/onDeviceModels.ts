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

export const identifySourceLanguage = async (text: string): Promise<string> => {
  const language = modelLanguage(await NativeTranslator.identifyLanguage(text));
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
