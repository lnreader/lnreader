import { applyTranslations, isRtlLanguage } from '../html';

const html = '<p>Hola <b>mundo</b></p>';

describe('isRtlLanguage', () => {
  it('knows right to left languages', () => {
    expect(isRtlLanguage('fa')).toBe(true);
    expect(isRtlLanguage('ar-SA')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);
  });
});

describe('text direction follows the target language', () => {
  it('uses ltr when translating into English', () => {
    const result = applyTranslations(
      html,
      ['Hello', 'world'],
      'translated',
      'en',
    );

    expect(result).toContain('dir="ltr"');
    expect(result).toContain('lang="en"');
    expect(result).not.toContain('dir="rtl"');
  });

  it('uses ltr for bilingual English output', () => {
    const result = applyTranslations(
      html,
      ['Hello', 'world'],
      'bilingual',
      'en',
    );

    expect(result).toContain('dir="ltr"');
    expect(result).not.toContain('dir="rtl"');
  });

  it('uses rtl when translating into Persian', () => {
    const result = applyTranslations(
      html,
      ['سلام', 'دنیا'],
      'translated',
      'fa',
    );

    expect(result).toContain('dir="rtl"');
  });
});
