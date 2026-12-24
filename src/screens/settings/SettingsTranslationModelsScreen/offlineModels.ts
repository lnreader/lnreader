import { create } from 'zustand';

import NativeTranslator from '@modules/native-translator';
import { getString } from '@i18n/translations';

/** Part of every other model, so it is neither downloaded nor deleted. */
export const BUILT_IN_LANGUAGE = 'en';

interface OfflineModels {
  /** Without the built-in language. Undefined until the engine has answered. */
  downloaded?: string[];
  /** Bytes on disk by language. */
  sizes: Record<string, number>;
  downloading: string[];
  /** Why the last download of a language failed. */
  errors: Record<string, string>;
}

/** Outside the screen, because a download goes on after leaving it. */
export const useOfflineModels = create<OfflineModels>()(() => ({
  sizes: {},
  downloading: [],
  errors: {},
}));

export const refreshOfflineModels = async (): Promise<void> => {
  const models = await NativeTranslator.getDownloadedModels();
  const downloaded = models.filter(language => language !== BUILT_IN_LANGUAGE);
  const sizes = await Promise.all(
    downloaded.map(async language => [
      language,
      await NativeTranslator.getModelSize(language),
    ]),
  );
  useOfflineModels.setState({ downloaded, sizes: Object.fromEntries(sizes) });
};

const downloadErrorMessage = (error: unknown): string => {
  switch ((error as { code?: string }).code) {
    case 'ERR_NO_NETWORK':
      return getString('onDeviceTranslation.noNetwork');
    case 'ERR_NO_WIFI':
      return getString('onDeviceTranslation.noWifi');
    case 'ERR_NO_SPACE':
      return getString('onDeviceTranslation.noSpace');
    case 'ERR_DOWNLOAD_TIMEOUT':
      return getString('onDeviceTranslation.timedOut');
    default:
      return getString('onDeviceTranslation.downloadFailed', {
        reason: error instanceof Error ? error.message : String(error),
      });
  }
};

/** Never rejects: a failure is kept in `errors`, next to its language. */
export const downloadOfflineModel = async (
  language: string,
  wifiOnly: boolean,
): Promise<void> => {
  useOfflineModels.setState(({ downloading, errors }) => {
    const { [language]: _, ...otherErrors } = errors;
    return { downloading: [...downloading, language], errors: otherErrors };
  });
  try {
    await NativeTranslator.downloadModel(language, wifiOnly);
    await refreshOfflineModels();
  } catch (error) {
    useOfflineModels.setState(({ errors }) => ({
      errors: { ...errors, [language]: downloadErrorMessage(error) },
    }));
  } finally {
    useOfflineModels.setState(({ downloading }) => ({
      downloading: downloading.filter(item => item !== language),
    }));
  }
};

export const deleteOfflineModel = async (language: string): Promise<void> => {
  await NativeTranslator.deleteModel(language);
  await refreshOfflineModels();
};
