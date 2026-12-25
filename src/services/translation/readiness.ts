/**
 * Whether a chapter can be translated offline or online right now, answered
 * before a job is queued so the reader learns what is missing at the moment of
 * choosing instead of from a failed job.
 */
import NativeTranslator from '@modules/native-translator';
import { getString } from '@i18n/translations';

import {
  identifyChapterLanguage,
  missingModels,
  missingModelsMessage,
} from './onDeviceModels';
import { getTranslationProvider } from './providers';
import { hasApiKey } from './secureStorage';
import {
  TranslationError,
  providerOrigin,
  type TranslationConfig,
  type TranslationOrigin,
} from './types';

interface ConfiguredProviders {
  config: TranslationConfig;
  /** The online provider last used before switching to the on-device engine. */
  onlineConfig?: TranslationConfig;
}

/** Undefined when `origin` is online and no online provider was ever chosen. */
export const configForOrigin = (
  { config, onlineConfig }: ConfiguredProviders,
  origin: TranslationOrigin,
): TranslationConfig | undefined => {
  if (origin === 'offline') {
    return { provider: 'ondevice' };
  }
  return providerOrigin(config.provider) === 'online' ? config : onlineConfig;
};

const onlineProblem = async (
  config: TranslationConfig | undefined,
): Promise<string | undefined> => {
  if (!config) {
    return getString('translateChapters.noOnlineProvider');
  }
  const provider = getTranslationProvider(config.provider);
  if (!provider.requiresApiKey(config)) {
    return undefined;
  }
  // An unreadable key store cannot prove the key exists, so it counts as none.
  const keyPresent = await hasApiKey(config.provider).catch(() => false);
  return keyPresent ? undefined : getString('translateChapters.noApiKey');
};

const offlineProblem = async (
  targetLang: string,
  sample: readonly string[] | undefined,
): Promise<string | undefined> => {
  if (sample?.length) {
    try {
      const source = await identifyChapterLanguage(sample);
      // Such a chapter needs no model, but the ones after it do.
      if (source !== targetLang) {
        const missing = await missingModels(source, targetLang);
        return missing.length ? missingModelsMessage(missing) : undefined;
      }
    } catch (error) {
      if (!(error instanceof TranslationError)) {
        throw error;
      }
    }
  }

  const missing = await missingModels(targetLang);
  if (missing.length) {
    return missingModelsMessage(missing);
  }
  // Without the text the source language is unknown, but translating needs a
  // model besides the target's, and English is always there.
  const downloaded = await NativeTranslator.getDownloadedModels();
  return downloaded.some(language => language !== targetLang)
    ? undefined
    : getString('translateChapters.noModels');
};

/**
 * What is missing, as a sentence for the reader, or undefined when ready.
 * `sample` is the paragraphs of a chapter to translate, when it is on the device;
 * with it the check covers the model of the chapter's own language too.
 */
export const translationProblem = (
  origin: TranslationOrigin,
  providers: ConfiguredProviders,
  targetLang: string,
  sample?: readonly string[],
): Promise<string | undefined> =>
  origin === 'offline'
    ? offlineProblem(targetLang, sample)
    : onlineProblem(configForOrigin(providers, 'online'));
