import NativeTranslator from '@modules/native-translator';

import { configForOrigin, translationProblem } from '../readiness';
import { hasApiKey } from '../secureStorage';
import type { TranslationConfig } from '../types';

jest.mock('../secureStorage', () => ({ hasApiKey: jest.fn() }));

const libre: TranslationConfig = {
  provider: 'libretranslate',
  endpoint: 'https://example.test',
  requiresApiKey: false,
};
const onDevice: TranslationConfig = { provider: 'ondevice' };

const downloaded = (...languages: string[]) =>
  jest
    .mocked(NativeTranslator.getDownloadedModels)
    .mockResolvedValue(['en', ...languages]);
const identified = (language: string) =>
  jest.mocked(NativeTranslator.identifyLanguage).mockResolvedValue(language);

beforeEach(() => {
  jest.clearAllMocks();
  downloaded();
});

describe('configForOrigin', () => {
  it('translates offline without the engine being the selected provider', () => {
    expect(configForOrigin({ config: libre }, 'offline')).toEqual(onDevice);
  });

  it('falls back to the online provider used before the engine was selected', () => {
    expect(
      configForOrigin({ config: onDevice, onlineConfig: libre }, 'online'),
    ).toEqual(libre);
    expect(configForOrigin({ config: onDevice }, 'online')).toBeUndefined();
  });
});

describe('offline', () => {
  const problem = (targetLang: string, sample?: string[]) =>
    translationProblem('offline', { config: libre }, targetLang, sample);

  it('says when there are no models at all', async () => {
    expect(await problem('en')).toMatch(/No translation models/);
  });

  it('names the missing model of the language to translate into', async () => {
    downloaded('ko');
    expect(await problem('fr')).toMatch(/not downloaded: Français/);
  });

  it('names the missing model of the chapter itself when its text is at hand', async () => {
    downloaded('ko');
    identified('ja');
    expect(await problem('en', ['吾輩は猫である。'])).toMatch(
      /not downloaded: 日本語/,
    );
  });

  it('is ready when both models are there', async () => {
    downloaded('ja', 'fr');
    identified('ja');
    expect(await problem('fr', ['吾輩は猫である。'])).toBeUndefined();
    expect(await problem('fr')).toBeUndefined();
  });

  it('checks further when the chapter at hand needs no translation', async () => {
    identified('en');
    expect(await problem('en', ['A note.'])).toMatch(/No translation models/);
    identified('fr');
    expect(await problem('fr', ['Une note.'])).toMatch(
      /not downloaded: Français/,
    );
  });

  it('treats a script variant as its language', async () => {
    downloaded('zh');
    identified('zh-Latn');
    expect(await problem('en', ['nǐ hǎo'])).toBeUndefined();
  });

  it.each(['und', 'haw'])(
    'leaves a chapter in the %s language to the run',
    async language => {
      downloaded('ko');
      identified(language);
      expect(await problem('en', ['***'])).toBeUndefined();
    },
  );

  it('still wants the target model when the language is unknown', async () => {
    identified('und');
    expect(await problem('fr', ['***'])).toMatch(/not downloaded: Français/);
  });
});

describe('online', () => {
  const gemini = {
    provider: 'gemini',
    model: 'm',
    systemPrompt: '',
    userPromptTemplate: '{TEXT}',
  } as TranslationConfig;

  it('says when no online provider was ever chosen', async () => {
    expect(
      await translationProblem('online', { config: onDevice }, 'en'),
    ).toMatch(/No online provider/);
  });

  it('says when the provider still needs its key', async () => {
    jest.mocked(hasApiKey).mockResolvedValue(false);
    expect(
      await translationProblem('online', { config: gemini }, 'en'),
    ).toMatch(/API key/);

    jest.mocked(hasApiKey).mockResolvedValue(true);
    expect(
      await translationProblem('online', { config: gemini }, 'en'),
    ).toBeUndefined();
  });

  it('does not ask for a key the provider does not need', async () => {
    expect(
      await translationProblem('online', { config: libre }, 'en'),
    ).toBeUndefined();
    expect(hasApiKey).not.toHaveBeenCalled();
  });
});
