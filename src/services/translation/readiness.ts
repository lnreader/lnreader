/**
 * Whether a chapter can be translated right now, answered before a job is
 * queued so the reader learns what is missing at the moment of choosing instead
 * of from a failed job.
 */
import { getString } from '@i18n/translations';

import { getTranslationProvider } from './providers';
import { hasApiKey } from './secureStorage';
import type { TranslationConfig } from './types';

/** What is missing, as a sentence for the reader, or undefined when ready. */
export const translationProblem = async (
  config: TranslationConfig,
): Promise<string | undefined> => {
  const provider = getTranslationProvider(config.provider);
  if (!provider.requiresApiKey(config)) {
    return undefined;
  }
  // An unreadable key store cannot prove the key exists, so it counts as none.
  const keyPresent = await hasApiKey(config.provider).catch(() => false);
  return keyPresent ? undefined : getString('translateChapters.noApiKey');
};
