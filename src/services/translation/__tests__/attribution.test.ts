import * as cheerio from 'cheerio';

import { GOOGLE_TRANSLATE_BADGE, withOfflineAttribution } from '../attribution';

const document =
  '<html><head></head><body class="a>b"><p>Text</p></body></html>';

it('puts the badge before the text, without anything to read aloud', () => {
  const $ = cheerio.load(withOfflineAttribution(document));
  const block = $('body').children().first();

  expect(block.find('img.translation-attribution').attr('src')).toBe(
    GOOGLE_TRANSLATE_BADGE,
  );
  expect(block.find('img').attr('alt')).toBe('Powered by Google Translate');
  expect(block.text()).toBe('');
  expect($('body').attr('class')).toBe('a>b');
  expect($('body').children().last().text()).toBe('Text');
});

it('is not misled by a stylesheet that mentions the body tag', () => {
  const styled = cheerio
    .load('<style>/* <body> */ p { margin: 0 }</style><p>Text</p>')
    .html();
  const $ = cheerio.load(withOfflineAttribution(styled));

  expect($('body').children().first().find('img').attr('src')).toBe(
    GOOGLE_TRANSLATE_BADGE,
  );
  expect($('style').text()).toBe('/* <body> */ p { margin: 0 }');
});

it('adds it only once', () => {
  const once = withOfflineAttribution(document);
  expect(withOfflineAttribution(once)).toBe(once);
});

it('keeps the image intact', () => {
  const png = Buffer.from(GOOGLE_TRANSLATE_BADGE.split(',')[1], 'base64');
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([352, 32]);
});
