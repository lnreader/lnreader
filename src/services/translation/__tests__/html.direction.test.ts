import { applyTranslations, isRtlLanguage } from '../html';

const html = '<p>Hola <b>mundo</b></p>';
const english = ['Hello', 'world'];
const persian = ['سلام', 'دنیا'];

describe('isRtlLanguage', () => {
  it('knows right to left languages', () => {
    expect(isRtlLanguage('fa')).toBe(true);
    expect(isRtlLanguage('ar-SA')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);
  });
});

describe('text direction follows the target language', () => {
  it('uses ltr when translating into English', () => {
    const result = applyTranslations(html, english, 'translated', 'en');

    expect(result).toContain('dir="ltr"');
    expect(result).toContain('lang="en"');
    expect(result).not.toContain('dir="rtl"');
  });

  it('uses ltr for bilingual English output', () => {
    const result = applyTranslations(html, english, 'bilingual', 'en');

    expect(result).toContain('dir="ltr"');
    expect(result).not.toContain('dir="rtl"');
  });

  it('uses rtl when translating into Persian', () => {
    const result = applyTranslations(html, persian, 'translated', 'fa');

    expect(result).toContain('dir="rtl"');
  });
});
