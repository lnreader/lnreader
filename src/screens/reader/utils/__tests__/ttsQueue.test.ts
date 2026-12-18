import { buildTtsQueueFromHtml, normalizeTtsText } from '../ttsQueue';

describe('background TTS queue', () => {
  it('keeps the selected side across chapter transitions without joining nested pairs', () => {
    const html =
      '<li><span class="original-text">One</span><span class="translated-text">واحد</span><span class="original-text">Two</span><span class="translated-text">اثنان</span></li><p hidden>skip</p>';
    expect(buildTtsQueueFromHtml(html, 'both')).toEqual([
      'One',
      'واحد',
      'Two',
      'اثنان',
    ]);
    expect(buildTtsQueueFromHtml(html, 'translation')).toEqual([
      'واحد',
      'اثنان',
    ]);
    expect(buildTtsQueueFromHtml(html, 'original')).toEqual(['One', 'Two']);
    expect(buildTtsQueueFromHtml('<p>Fallback</p>', 'translation')).toEqual([
      'Fallback',
    ]);
  });

  it('preserves paragraph order without duplicating inline markup', () => {
    expect(
      buildTtsQueueFromHtml(
        '<section><p>First <em>paragraph</em></p><p><span>Second</span></p></section>',
      ),
    ).toEqual(['First paragraph', 'Second']);
  });

  it('preserves intentionally repeated paragraphs', () => {
    expect(buildTtsQueueFromHtml('<p>Same</p><p>Same</p>')).toEqual([
      'Same',
      'Same',
    ]);
  });

  it('drops divider-only paragraphs', () => {
    expect(
      buildTtsQueueFromHtml('<p>Before</p><p>———</p><p>After</p>'),
    ).toEqual(['Before', 'After']);
  });

  it('normalizes whitespace and surrounding quotes', () => {
    expect(normalizeTtsText('  “Hello   world.” ')).toBe('Hello world.');
  });

  it('strips decorative symbols the same way as the WebView queue (issue 2063)', () => {
    expect(
      buildTtsQueueFromHtml(
        [
          '<p>[Ding! Host has connected.]</p>',
          '<p>Status: [?]</p>',
          '<p>["Status"]</p>',
          '<p>• *Important* ❖ HP 100/100, ATK +5, 99%, $50</p>',
          '<p>Tom &amp; Jerry, @reader</p>',
          '<p>He hesitated... then spoke.</p>',
          '<p>✦✦✦</p>',
          '<p>【】「」</p>',
          '<p>「你好，世界。」</p>',
        ].join(''),
      ),
    ).toEqual([
      'Ding! Host has connected.',
      'Status: ?',
      'Status',
      'Important HP 100/100, ATK +5, 99%, $50',
      'Tom & Jerry, @reader',
      'He hesitated… then spoke.',
      '你好，世界。',
    ]);
  });

  it.each([
    ['<User: Quinn Talen>', 'User: Quinn Talen'],
    ['<Race: Human>', 'Race: Human'],
    ['< Level 1>', 'Level 1'],
    ['<0/100 exp>', '0/100 exp'],
    ['<HP 10/10>', 'HP 10/10'],
    ['<Strength: 10>', 'Strength: 10'],
    ['<"Status">', 'Status'],
    ['HP<30%', 'HP<30%'],
    ['a>b', 'a>b'],
    ['a<b and c>d', 'a<b and c>d'],
    ['HP≤30%', 'HP≤30%'],
    ['1 < 2', '1 < 2'],
    ['1 < 2 and 3 > 2', '1 < 2 and 3 > 2'],
    ['<<Fireball>>', 'Fireball'],
    ['<<Skill: Appraisal>> acquired', 'Skill: Appraisal acquired'],
    ['1 << 2', '1 << 2'],
    ['x >> y', 'x >> y'],
    ['Gender: ♀', 'Gender: ♀'],
    ['Gender: ♂', 'Gender: ♂'],
    ['Quest 1: ✓', 'Quest 1: ✓'],
    ['Quest 2: ✗', 'Quest 2: ✗'],
    ['3*4', '3*4'],
    ['*sigh*', 'sigh'],
    ['2 ➕ 2', '2 ➕ 2'],
    ['[كيف حالك؟]', 'كيف حالك؟'],
    ['【क्या हुआ।】', 'क्या हुआ।'],
    ['می\u200cخواهم', 'می\u200cخواهم'],
    ['क्\u200dष', 'क्\u200dष'],
    ['HP | MP', 'HP MP'],
    ['ＨＰ｜ＭＰ', 'ＨＰ ＭＰ'],
    ['Name: ____', 'Name:'],
    ['＿＿ end', 'end'],
    ['※注意', '注意'],
    ['See note†', 'See note'],
    ['‡ Footnote', 'Footnote'],
    ['¶ 12', '12'],
    ['«Привет»', 'Привет'],
    ['‹oui›', 'oui'],
    ['⬛ Status ⬛', 'Status'],
    ['😀 hi', 'hi'],
    ['👍\ufe0f ok', 'ok'],
    ['👨\u200d👩\u200d👧 home', 'home'],
    ['⚠️ Warning', 'Warning'],
    ['⚔️ Battle ⚡', 'Battle'],
    ['🇺🇸 flag', 'flag'],
    ['I ❤ you', 'I you'],
    ['▶️ Start', 'Start'],
    ['◼️◼️◼️', ''],
    ['✦\ufe0e✦\ufe0e', ''],
    ['Done ✅', 'Done ✅'],
    ['Failed ❌', 'Failed ❌'],
    ['A♠', 'A♠'],
    ['🤷\u200d♀\ufe0f', ''],
    ['I give up 🤦🏽\u200d♂\ufe0f', 'I give up'],
    ['⏳ Loading ⏰', 'Loading'],
    ['🆕 Skill', 'Skill'],
    ['<Level 1 -> 2>', 'Level 1 -> 2'],
    ['<Strength: 10 => 12>', 'Strength: 10 => 12'],
    ['【Status Window】', 'Status Window'],
    ['（注）【第12章】', '注 第12章'],
    ['『再见！』他说。', '再见！ 他说。'],
    ['كيف حالك؟', 'كيف حالك؟'],
    ['क्या हुआ।', 'क्या हुआ।'],
    ['نعم، لا؛ ربما', 'نعم، لا؛ ربما'],
    ['یہ کتاب ہے۔', 'یہ کتاب ہے۔'],
    ['जय हो॥', 'जय हो॥'],
    ['¿Qué pasa? ¡Hola!', '¿Qué pasa? ¡Hola!'],
    ['Ինչպե՞ս ես', 'Ինչպե՞ս ես'],
    ['ሰላም ነው።', 'ሰላም ነው።'],
    ['【كيف حالك؟】', 'كيف حالك؟'],
    ['[क्या हुआ।]', 'क्या हुआ।'],
  ])('matches the WebView symbol rules for %s', (input, expected) => {
    expect(normalizeTtsText(input)).toBe(expected);
  });

  it('preserves word boundaries across line breaks', () => {
    expect(
      buildTtsQueueFromHtml('<p>Hello<br>world</p><p>One<br><br>more line</p>'),
    ).toEqual(['Hello world', 'One more line']);
  });
});
