import type { TranslationProvider, TranslationSettings } from '../types';
import { googleEnhancedProvider, googleSimpleProvider } from './google';
import { createLibreTranslateProvider } from './libreTranslate';
import { createOpenAiCompatibleProvider } from './openAiCompatible';

/**
 * Builds the provider chain for the selected provider. The engine tries them
 * in order, so Google Enhanced falls back to Google Simple.
 */
export const createProviders = (
  settings: TranslationSettings,
): TranslationProvider[] => {
  switch (settings.provider) {
    case 'googleSimple':
      return [googleSimpleProvider];
    case 'libreTranslate':
      return [
        createLibreTranslateProvider({
          baseUrl: settings.libreTranslateUrl,
          apiKey: settings.libreTranslateApiKey || undefined,
        }),
      ];
    case 'openAiCompatible':
      return [
        createOpenAiCompatibleProvider({
          baseUrl: settings.openAiBaseUrl,
          apiKey: settings.openAiApiKey || undefined,
          model: settings.openAiModel,
        }),
      ];
    case 'googleEnhanced':
    default:
      return [googleEnhancedProvider, googleSimpleProvider];
  }
};
