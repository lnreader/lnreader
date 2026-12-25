import NativeTranslator from '@modules/native-translator';

import { TARGET_LANGUAGES, languageLabel } from '../languages';
import { identifySourceLanguage, missingModels } from '../onDeviceModels';
import { onDeviceProvider } from '../providers/onDevice';

const native = jest.mocked(NativeTranslator);

const context = (sourceLang: string, targetLang: string) => ({
  config: { provider: 'ondevice' as const },
  sourceLang,
  targetLang,
  signal: new AbortController().signal,
});

beforeEach(() => {
  native.getSupportedLanguages.mockReturnValue(['en', 'ko', 'es', 'tl', 'zh']);
  native.getDownloadedModels.mockResolvedValue(['en', 'ko']);
  native.translate.mockReset();
  native.translate.mockImplementation(async texts =>
    texts.map(text => text.toUpperCase()),
  );
});

describe('identifySourceLanguage', () => {
  it.each([
    ['ko', 'ko'],
    ['zh-Latn', 'zh'],
    ['fil', 'tl'],
  ])('reads %s as the model %s', async (identified, model) => {
    native.identifyLanguage.mockResolvedValue(identified);
    expect(await identifySourceLanguage('text')).toBe(model);
  });

  it('says so when there is no model for the language', async () => {
    native.identifyLanguage.mockResolvedValue('la');
    await expect(identifySourceLanguage('Lorem ipsum')).rejects.toMatchObject({
      kind: 'config',
      message: 'Offline translation does not support la',
    });
  });
});

it('lists each missing model once', async () => {
  expect(await missingModels('es', 'es', 'ko')).toEqual(['es']);
});

it('has a name for every language of the engine', () => {
  // The 59 codes of
  // https://developers.google.com/ml-kit/language/translation/translation-language-support
  const codes =
    'af ar be bg bn ca cs cy da de el en eo es et fa fi fr ga gl gu he hi hr ht hu id is it ja ka kn ko lt lv mk mr ms mt nl no pl pt ro ru sk sl sq sv sw ta te th tl tr uk ur vi zh'.split(
      ' ',
    );
  expect(codes).toHaveLength(59);
  expect(codes.filter(code => languageLabel(code) === code)).toEqual([]);
  expect(TARGET_LANGUAGES).toHaveLength(16);
});

describe('onDeviceProvider', () => {
  it('translates in small calls and keeps the order', async () => {
    const texts = Array.from({ length: 20 }, (_, index) => `t${index}`);

    const result = await onDeviceProvider.translateBatch(
      texts,
      context('ko', 'en'),
    );

    expect(result).toEqual(texts.map(text => text.toUpperCase()));
    expect(native.translate.mock.calls.map(([part]) => part.length)).toEqual([
      8, 8, 4,
    ]);
  });

  it('names the model to download instead of translating', async () => {
    await expect(
      onDeviceProvider.translateBatch(['t'], context('ko', 'es')),
    ).rejects.toMatchObject({
      kind: 'config',
      message: expect.stringContaining('Español'),
    });
    expect(native.translate).not.toHaveBeenCalled();
  });

  it('leaves text alone that is already in the target language', async () => {
    expect(
      await onDeviceProvider.translateBatch(['t'], context('en', 'en')),
    ).toEqual(['t']);
    expect(native.translate).not.toHaveBeenCalled();
  });

  it('stops between calls when cancelled', async () => {
    const controller = new AbortController();
    native.translate.mockImplementation(async texts => {
      controller.abort();
      return texts;
    });

    await expect(
      onDeviceProvider.translateBatch(new Array(9).fill('t'), {
        ...context('ko', 'en'),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(native.translate).toHaveBeenCalledTimes(1);
  });
});
