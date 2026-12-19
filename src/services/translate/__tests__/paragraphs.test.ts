import * as cheerio from 'cheerio';
import { translateHtml } from '@utils/translate';
import { gtxQueue } from '../providers/gtxQueue';
import { GtxProvider } from '../providers/gtxProvider';
import { translatePaidBatch } from '../paragraphs';
import { repairCachedImages } from '../chapterImages';
import NativeFile from '@modules/native-file';

afterEach(() => jest.restoreAllMocks());

it('repairs stale online and restored image URLs without hiding images with their original paragraph', async () => {
  const source = '/library/20/11/index.html';
  jest
    .mocked(NativeFile.readFile)
    .mockResolvedValueOnce(
      '<img src="file:///library/20/11/0.b64.png"><img src="file:///library/20/11/1.b64.png">',
    );
  const cached =
    '<p class="original-text">One<img src="https://example.org/1" srcset="https://example.org/highres 2x"></p><p class="translated-text">واحد</p><img src="file:///old-book/1.png">';
  const $ = cheerio.load(await repairCachedImages(cached, source, false));
  expect(
    $('img')
      .toArray()
      .map(el => $(el).attr('src')),
  ).toEqual([
    'file:///library/20/11/0.b64.png',
    'file:///library/20/11/1.b64.png',
  ]);
  expect($('.original-text img, [srcset]')).toHaveLength(0);
  expect($('.translated-text').text()).toBe('واحد');
});

it('leaves translated EPUB text intact and handles missing source images without a new translation', async () => {
  const request = jest.spyOn(gtxQueue, 'request');
  const translated =
    '<p class="translated-text">نص</p><img src="https://example.org/1">';
  jest.mocked(NativeFile.readFile).mockRejectedValueOnce(new Error('Offline'));
  const html = await repairCachedImages(
    translated,
    '/library/12/1/index.html',
    true,
  );
  expect(
    await translateHtml(html, 'ar', { providerId: 'gtx', localBook: true }),
  ).toBe(translated);
  expect(request).not.toHaveBeenCalled();
});

it('keeps line breaks, repeated paragraphs, headings and source markup in order', async () => {
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockResolvedValue('أول||||موضع||||موضع||||آخر');
  const html = await translateHtml(
    '<h2>Start</h2><div>Again\nAgain</div><p>Last <i>name</i></p>',
    'ar',
  );
  expect(request.mock.calls[0][0].split('\n\n||||\n\n')).toEqual([
    'Start',
    'Again',
    'Again',
    'Last name',
  ]);
  const $ = cheerio.load(html);
  expect($('h2.translated-text').text()).toBe('أول');
  expect(
    $('.translated-text')
      .toArray()
      .map(el => $(el).text()),
  ).toEqual(['أول', 'موضع', 'موضع', 'آخر']);
  expect($('p.original-text i').text()).toBe('name');
});

it('pairs nested prose in order and keeps inline formatting, images, list and table structure', async () => {
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockImplementation(async text =>
      text
        .split('\n\n||||\n\n')
        .map(t => 'ع ' + t)
        .join('||||'),
    );
  const html = await translateHtml(
    '<div>Start <b>bold</b><p>Hello <em>there</em><br>Second<img src="file:///a.png" onerror="bad()">after</p>' +
      '<ul><li>A<ul><li>B</li></ul>C</li></ul><table><tr><td>Cell</td></tr></table>End</div>' +
      '<script>bad()</script><style>body{display:none}</style><p hidden>secret</p><meta http-equiv="refresh">',
    'ar',
  );
  const $ = cheerio.load(html);
  const source = [
    'Start bold',
    'Hello there',
    'Second',
    'after',
    'A',
    'B',
    'C',
    'Cell',
    'End',
  ];
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].split('\n\n||||\n\n')).toEqual(source);
  expect(
    $('.original-text')
      .toArray()
      .map(el => $(el).text()),
  ).toEqual(source);
  expect(
    $('.translated-text[dir=rtl][lang=ar]')
      .toArray()
      .map(el => $(el).text()),
  ).toEqual(source.map(t => 'ع ' + t));
  expect($('li')).toHaveLength(2);
  expect($('td .translated-text').text()).toBe('ع Cell');
  expect($('em').text()).toBe('there');
  expect($('img').attr('src')).toBe('file:///a.png');
  expect($('.original-text img, [onerror], script, style, meta')).toHaveLength(
    0,
  );
  expect(await translateHtml(html, 'ar')).toBe(html);
  expect(request).toHaveBeenCalledTimes(1);
});

it('splits one long paragraph into bounded requests without losing characters or splitting emoji', async () => {
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockImplementation(async text => text);
  const line = '界'.repeat(4799) + '😀' + '书'.repeat(5500);
  const result = await GtxProvider.translateBatch([line], 'ar');
  expect(result).toEqual([line]);
  expect(request).toHaveBeenCalledTimes(3);
  for (const [part] of request.mock.calls) {
    expect(part.length).toBeLessThanOrEqual(4800);
    expect(() => encodeURIComponent(part)).not.toThrow();
  }
});

it('prefers sentence breaks and restores the paragraph after translation', async () => {
  const sentence = 'word '.repeat(800) + 'done.';
  const request = jest
    .spyOn(gtxQueue, 'request')
    .mockResolvedValueOnce('الأول')
    .mockResolvedValueOnce('التالي');
  const html = await translateHtml(
    '<p>' + sentence + ' ' + 'Later '.repeat(300) + '</p>',
    'ar',
  );
  expect(request.mock.calls[0][0]).toBe(sentence);
  const $ = cheerio.load(html);
  expect($('.translated-text')).toHaveLength(1);
  expect($('.translated-text').text()).toBe('الأول التالي');
});

it('keeps literal pipe dividers separate and rejects incomplete responses', async () => {
  jest.spyOn(gtxQueue, 'request').mockImplementation(async text => text);
  expect(
    await GtxProvider.translateBatch(['First', '||||', 'Last'], 'ar'),
  ).toEqual(['First', '||||', 'Last']);
  await expect(
    translatePaidBatch(['first', 'last'], 100, 100, async () => ['first']),
  ).rejects.toThrow('Incomplete');
});

it('respects both item and length limits without changing paid provider order', async () => {
  const request = jest.fn(async (parts: string[]) => parts);
  const input = [
    ...Array.from({ length: 129 }, (_, i) => String(i)),
    'x'.repeat(9001),
  ];
  expect(await translatePaidBatch(input, 4500, 128, request)).toEqual(input);
  expect(request.mock.calls.map(([batch]) => batch.length)).toEqual([
    128, 1, 1, 1, 1,
  ]);
});

it('translates a whole remote chapter inside a single translated-text tag', async () => {
  jest.spyOn(GtxProvider, 'translateBatch').mockResolvedValue(['غائم']);
  const $ = cheerio.load(
    await translateHtml('<p class="note translated-text">Cloudy</p>', 'ar', {
      providerId: 'gtx',
      localBook: false,
    }),
  );
  expect($('.note.original-text').text()).toBe('Cloudy');
  expect($('.translated-text').text()).toBe('غائم');
});

it.each([
  '<p class="translated-text">Cloudy</p><p>Sunrise</p>',
  '<div class="translated-text"><p>Cloudy</p><p>Sunrise</p></div>',
  '<p class="original-text">Cloudy</p><p>Sunrise</p>',
])('translates a source that uses reader classes: %s', async source => {
  const request = jest
    .spyOn(GtxProvider, 'translateBatch')
    .mockResolvedValue(['غائم', 'شروق']);
  const html = await translateHtml(source, 'ar');
  const $ = cheerio.load(html);
  expect(request).toHaveBeenCalledTimes(1);
  expect($('.original-text').text()).toBe('CloudySunrise');
  expect($('.translated-text[lang=ar][dir=rtl]').text()).toBe('غائمشروق');
  expect($('.original-text.translated-text')).toHaveLength(0);
});
