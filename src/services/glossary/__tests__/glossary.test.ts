import { MMKVStorage, setMMKVObject } from '@utils/mmkv/mmkv';
import {
  applyGlossary,
  parseGlossary,
  readerGlossary,
  glossaryKey,
} from '../glossary';

describe('reader glossary', () => {
  const novel = { pluginId: 'test', path: '/scope' };
  afterEach(() => {
    MMKVStorage.remove(glossaryKey(novel));
  });

  it('applies only the novel’s own terms, longest first, including hidden ones', () => {
    setMMKVObject(glossaryKey(novel), { Lin: '', 'Lin Fan': 'Rin Fan' });
    const rules = readerGlossary(novel);
    expect(new Map(rules.entries).get('Lin')).toBe('');
    expect('Lin Fan Linda Lin'.match(new RegExp(rules.pattern, 'g'))).toEqual([
      'Lin Fan',
      'Lin',
    ]);
    expect(
      readerGlossary({ pluginId: 'test', path: '/other' }).entries,
    ).toEqual([]);
  });
});

describe('applyGlossary', () => {
  it('replaces terms in text only, not in tags', () => {
    expect(
      applyGlossary('<p class="Lin">Lin said hi</p>', { Lin: 'Rin' }),
    ).toBe('<p class="Lin">Rin said hi</p>');
  });

  it('prefers the longest term', () => {
    expect(
      applyGlossary('<p>Lin Fan met Lin</p>', { Lin: 'L', 'Lin Fan': 'LF' }),
    ).toBe('<p>LF met L</p>');
  });

  it('does not chain replacements', () => {
    expect(applyGlossary('A B', { A: 'B', B: 'C' })).toBe('B C');
  });

  it('escapes regex characters and html in replacements', () => {
    expect(applyGlossary('a.b axb', { 'a.b': '<x>' })).toBe('&lt;x&gt; axb');
  });

  it('matches Latin terms as whole words only', () => {
    expect(
      applyGlossary("<p>Lin met Linda, Lin's friend, at Berlin.</p>", {
        Lin: 'Rin',
      }),
    ).toBe("<p>Rin met Linda, Rin's friend, at Berlin.</p>");
  });

  it('falls back to a shorter term when the longer one is mid-word', () => {
    expect(
      applyGlossary('Lin Fanxing and Lin Fan', { Lin: 'L', 'Lin Fan': 'LF' }),
    ).toBe('L Fanxing and LF');
  });

  it('treats accented letters as part of a word', () => {
    expect(applyGlossary('José Joséa', { José: 'Joe' })).toBe('Joe Joséa');
  });

  it('does not need word boundaries for CJK terms', () => {
    expect(applyGlossary('<p>林凡说林凡们</p>', { 林凡: 'Lin Fan' })).toBe(
      '<p>Lin Fan说Lin Fan们</p>',
    );
  });

  it('matches encoded text the way the reader shows it', () => {
    expect(applyGlossary('<p>&#76;in &amp; Lin</p>', { Lin: 'Rin' })).toBe(
      '<p>Rin &amp; Rin</p>',
    );
  });

  it('leaves links, scripts and untouched text alone', () => {
    expect(
      applyGlossary(
        '<p>x&nbsp;y</p><a href="#">Lin</a><style>.Lin{}</style><p>Lin</p>',
        { Lin: 'Rin' },
      ),
    ).toBe('<p>x&nbsp;y</p><a href="#">Lin</a><style>.Lin{}</style><p>Rin</p>');
  });

  it('is a no-op with an empty glossary', () => {
    expect(applyGlossary('<p>x</p>', {})).toBe('<p>x</p>');
  });
});

describe('parseGlossary', () => {
  it('parses JSON', () => {
    expect(parseGlossary('{"Lin": "Rin", "": "x", "n": 1}')).toEqual({
      Lin: 'Rin',
    });
  });

  it('parses lines', () => {
    expect(parseGlossary('Lin = Rin\nShen => God\nbad line\nA\tB')).toEqual({
      Lin: 'Rin',
      Shen: 'God',
      A: 'B',
    });
  });

  it('rejects junk', () => {
    expect(parseGlossary('{oops')).toBeNull();
    expect(parseGlossary('nothing here')).toBeNull();
  });
});
