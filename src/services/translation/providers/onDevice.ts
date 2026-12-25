/**
 * On-device translation. The models are downloaded once per language and the
 * text never leaves the phone.
 */
import NativeTranslator from '@modules/native-translator';

import {
  TranslationError,
  type OnDeviceConfig,
  type TranslationProvider,
} from '../types';
import {
  identifySourceLanguage,
  missingModels,
  missingModelsMessage,
} from '../onDeviceModels';

/** Small enough that cancelling a run takes effect within a few paragraphs. */
const TEXTS_PER_CALL = 8;

export const onDeviceProvider: TranslationProvider<OnDeviceConfig> = {
  id: 'ondevice',
  isLocal: true,
  requiresApiKey: () => false,
  defaultConfig: { provider: 'ondevice' },
  translateBatch: async (texts, { sourceLang, targetLang, signal }) => {
    const source =
      sourceLang === 'auto'
        ? await identifySourceLanguage(texts.join('\n'))
        : sourceLang;
    if (source === targetLang) {
      return texts;
    }

    const missing = await missingModels(source, targetLang);
    if (missing.length) {
      throw new TranslationError('config', missingModelsMessage(missing));
    }

    const translations: string[] = [];
    for (let start = 0; start < texts.length; start += TEXTS_PER_CALL) {
      if (signal.aborted) {
        throw new TranslationError('timeout', 'Translation was cancelled.');
      }
      translations.push(
        ...(await NativeTranslator.translate(
          texts.slice(start, start + TEXTS_PER_CALL),
          source,
          targetLang,
        )),
      );
    }
    return translations;
  },
};
