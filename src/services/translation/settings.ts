import { useCallback, useMemo } from 'react';
import { useMMKVString } from 'react-native-mmkv';

import { MMKVStorage } from '@utils/mmkv/mmkv';

import {
  DEFAULT_TRANSLATION_SETTINGS,
  type TranslationSettings,
  type TranslationViewMode,
} from './types';

export const TRANSLATION_SETTINGS = 'TRANSLATION_SETTINGS';

const modeKey = (novelId: number) => `TRANSLATION_MODE_${novelId}`;

const MODES: TranslationViewMode[] = ['translated', 'bilingual', 'original'];

const parseSettings = (raw: string | undefined): TranslationSettings => {
  if (!raw) {
    return DEFAULT_TRANSLATION_SETTINGS;
  }
  try {
    return {
      ...DEFAULT_TRANSLATION_SETTINGS,
      ...(JSON.parse(raw) as Partial<TranslationSettings>),
    };
  } catch {
    return DEFAULT_TRANSLATION_SETTINGS;
  }
};

/** A novel without its own choice follows the automatic translation setting. */
const parseMode = (
  raw: string | undefined,
  autoTranslate: boolean,
): TranslationViewMode => {
  const stored = MODES.find(mode => mode === raw);
  if (stored) {
    return stored;
  }
  return autoTranslate ? 'translated' : 'original';
};

export const getTranslationSettings = (): TranslationSettings =>
  parseSettings(MMKVStorage.getString(TRANSLATION_SETTINGS));

export const getTranslationMode = (novelId: number): TranslationViewMode =>
  parseMode(
    MMKVStorage.getString(modeKey(novelId)),
    getTranslationSettings().autoTranslate,
  );

export const setNovelTranslationMode = (
  novelId: number,
  mode: TranslationViewMode,
) => {
  MMKVStorage.set(modeKey(novelId), mode);
};

/**
 * Settings are stored as one JSON string. API keys are kept the same way as
 * the app's other settings, which is not encrypted storage.
 */
export const useTranslationSettings = () => {
  const [raw, setRaw] = useMMKVString(TRANSLATION_SETTINGS);
  const settings = useMemo(() => parseSettings(raw), [raw]);
  const updateSettings = useCallback(
    (patch: Partial<TranslationSettings>) => {
      setRaw(JSON.stringify({ ...settings, ...patch }));
    },
    [settings, setRaw],
  );
  return { settings, updateSettings };
};

export const useTranslationMode = (novelId: number): TranslationViewMode => {
  const [raw] = useMMKVString(modeKey(novelId));
  const [settingsRaw] = useMMKVString(TRANSLATION_SETTINGS);
  return parseMode(raw, parseSettings(settingsRaw).autoTranslate);
};
