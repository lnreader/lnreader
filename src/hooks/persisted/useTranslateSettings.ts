import { useMMKVObject } from 'react-native-mmkv';
import { ProviderId } from '@services/translate/types';

export const TRANSLATE_SETTINGS = 'TRANSLATE_SETTINGS';

export type TranslationScope = 'both' | 'original' | 'translation';

export interface TranslateSettings {
  searchScope?: TranslationScope;
  speechScope?: TranslationScope;
  translateEnabled: boolean;
  downloadNextTranslation?: boolean;
  translateMode: 'translated' | 'dual';
  translateTargetLanguage: string;
  translateColor: string;
  translateItalic: boolean;
  translateUnderline: boolean;
  translateProvider: ProviderId;
  deeplPlan: 'free' | 'pro';
  microsoftRegion: string;
  translateTextAlign: 'origin' | 'left' | 'right' | 'center' | 'justify';
}

export const initialTranslateSettings: TranslateSettings = {
  translateEnabled: false,
  downloadNextTranslation: false,
  translateMode: 'dual',
  translateTargetLanguage: 'es',
  translateColor: '#6b7280',
  translateItalic: true,
  translateUnderline: false,
  translateProvider: 'gtx',
  deeplPlan: 'free',
  microsoftRegion: 'eastus',
  translateTextAlign: 'origin',
};

export const useTranslateSettings = () => {
  const [translateSettings = initialTranslateSettings, setSettings] =
    useMMKVObject<TranslateSettings>(TRANSLATE_SETTINGS);

  const setTranslateSettings = (values: Partial<TranslateSettings>) =>
    setSettings({ ...translateSettings, ...values });

  return {
    ...translateSettings,
    setTranslateSettings,
  };
};
