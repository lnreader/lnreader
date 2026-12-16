import { applyTranslations, extractTexts } from '../html';

const html =
  '<h1>Chapter 1</h1><p>Hello <b>world</b>!</p>' +
  '<img src="https://example.com/a.png" alt="cover">' +
  '<script>var keep = "me";</script><style>p{color:red}</style>' +
  '<p>***</p><p translate="no">Skip me</p><code>let x = 1</code>';

const translations = ['فصل ۱', 'سلام', 'دنیا'];

describe('extractTexts', () => {
  it('returns visible text in order and skips non-text content', () => {
    expect(extractTexts(html)).toEqual(['Chapter 1', 'Hello', 'world']);
  });
});

describe('applyTranslations', () => {
  it('replaces text only and leaves markup, URLs, scripts and styles', () => {
    const result = applyTranslations(html, translations, 'translated', 'fa');

    expect(result).toContain('فصل ۱');
    expect(result).not.toContain('Chapter 1');
    expect(result).toContain('src="https://example.com/a.png"');
    expect(result).toContain('var keep = "me";');
    expect(result).toContain('p{color:red}');
    expect(result).toContain('Skip me');
    expect(result).toContain('let x = 1');
  });

  it('keeps the space before inline elements', () => {
    const result = applyTranslations(html, translations, 'translated', 'fa');
    expect(result).toContain('سلام <b>');
  });

  it('marks translated content as right to left', () => {
    const result = applyTranslations(html, translations, 'translated', 'fa');
    expect(result).toContain('dir="rtl"');
    expect(result).toContain('lang="fa"');
  });

  it('keeps the original next to the translation in bilingual mode', () => {
    const result = applyTranslations(html, translations, 'bilingual', 'fa');

    expect(result).toContain('Chapter 1');
    expect(result).toContain('فصل ۱');
    expect(result).toContain('class="lnr-translation"');
  });
});
