import { requireNativeModule } from 'expo-modules-core';

/** Everything runs on the device; only `downloadModel` uses the network. */
type NativeTranslatorModule = {
  /** ISO 639-1 codes (a few are ISO 639-2) the engine can translate. */
  getSupportedLanguages(): string[];
  /** Downloaded languages. English is built in and always included. */
  getDownloadedModels(): Promise<string[]>;
  /** Bytes a downloaded model takes on disk, 0 when it isn't downloaded. */
  getModelSize(language: string): Promise<number>;
  downloadModel(language: string, wifiOnly: boolean): Promise<void>;
  deleteModel(language: string): Promise<void>;
  /** The text's language, or `und` when the engine can't tell. */
  identifyLanguage(text: string): Promise<string>;
  /** Translations in the order of `texts`. Both models must be downloaded. */
  translate(
    texts: string[],
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<string[]>;
};

export default requireNativeModule<NativeTranslatorModule>('NativeTranslator');
