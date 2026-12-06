import { buildTtsQueueFromHtml, normalizeTtsText } from '../ttsQueue';

describe('background TTS queue', () => {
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
      '「你好，世界。」',
    ]);
  });

  it('preserves word boundaries across line breaks', () => {
    expect(
      buildTtsQueueFromHtml('<p>Hello<br>world</p><p>One<br><br>more line</p>'),
    ).toEqual(['Hello world', 'One more line']);
  });
});
