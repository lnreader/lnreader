import { inlineReaderAssets, readerFontScript } from '../readerAssets';

jest.mock('expo-file-system', () => ({
  Paths: { bundle: 'bundle' },
  File: jest.fn((...parts: string[]) => ({
    textSync: () => `text:${parts.join('/')}`,
    base64Sync: () => `base64:${parts.join('/')}`,
  })),
}));

describe('inlineReaderAssets on iOS', () => {
  it('inlines reader stylesheets from the app bundle', () => {
    expect(
      inlineReaderAssets(
        '<link rel="stylesheet" href="file:///android_asset/css/index.css">',
      ),
    ).toBe('<style>text:bundle/ReaderAssets.bundle/css/index.css</style>');
  });

  it('inlines downloaded chapter images', () => {
    expect(inlineReaderAssets('<img src="file:///novels/1/0.b64.png">')).toBe(
      '<img src="data:image/png;base64,base64:file:///novels/1/0.b64.png">',
    );
  });

  it('drops files that are not page assets', () => {
    expect(inlineReaderAssets('<img src="file:///Library/app.db">')).toBe(
      '<img src="">',
    );
  });
});

describe('readerFontScript on iOS', () => {
  it('hands the page the font as a data URI', () => {
    expect(readerFontScript('lora')).toBe(
      'reader.fontUrls["lora"] = "data:font/ttf;base64,base64:bundle/ReaderAssets.bundle/fonts/lora.ttf";',
    );
  });

  it('sends nothing for the default font', () => {
    expect(readerFontScript('')).toBe('');
  });
});
