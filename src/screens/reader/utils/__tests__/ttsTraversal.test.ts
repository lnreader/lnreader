import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

type TestNode = TestElement | { nodeName: '#text'; text: string };
type TestNodeList = TestNode[] & { item(index: number): TestNode };

class TestElement {
  readonly childNodes: TestNodeList;
  readonly children: TestElement[];

  constructor(
    readonly nodeName: string,
    childNodes: TestNode[],
  ) {
    this.childNodes = [...childNodes] as TestNodeList;
    this.childNodes.item = index => this.childNodes[index];
    this.children = childNodes.filter(
      (node): node is TestElement => node instanceof TestElement,
    );
  }

  hasChildNodes() {
    return this.childNodes.length > 0;
  }

  get innerText(): string {
    return this.childNodes
      .map(node => (node instanceof TestElement ? node.innerText : node.text))
      .join('');
  }
}

type TtsTraversal = {
  getAllReadableElements(element: TestElement): TestElement[];
  normalizeText(text: string): string;
  next(): void;
  pause(): void;
  previous(): void;
  resume(): void;
  setActiveIndex(index: number): void;
  setPlaybackState(state: string): void;
  started: boolean;
  textQueue: string[];
  totalElements: number;
};

type TtsPostEvent = {
  type: string;
  data?: { command?: string };
};

const text = (value: string): TestNode => ({
  nodeName: '#text',
  text: value,
});

const element = (name: string, ...children: TestNode[]) =>
  new TestElement(name.toUpperCase(), children);

const loadTtsTraversal = (
  chapterElement: TestElement,
  postedEvents: TtsPostEvent[] = [],
): TtsTraversal => {
  const core = readFileSync(
    join(process.cwd(), 'assets/reader/js/core.js'),
    'utf8',
  );
  const start = core.indexOf('window.tts = new (function () {');
  const closing = '\n})();';
  const end = core.indexOf(closing, start);

  if (start < 0 || end < 0) {
    throw new Error('Could not locate the reader TTS implementation');
  }

  const context: {
    document: { getElementById(): null };
    reader: {
      chapterElement: TestElement;
      post(event: TtsPostEvent): void;
    };
    window: { tts?: TtsTraversal };
  } = {
    document: { getElementById: () => null },
    reader: {
      chapterElement,
      post: event => postedEvents.push(event),
    },
    window: {},
  };

  runInNewContext(core.slice(start, end + closing.length), context);

  if (!context.window.tts) {
    throw new Error('Reader TTS implementation did not initialize');
  }

  return context.window.tts;
};

const getQueuedText = (chapter: TestElement): string[] => {
  const tts = loadTtsTraversal(chapter);
  return tts
    .getAllReadableElements(chapter)
    .map(readableElement => tts.normalizeText(readableElement.innerText))
    .filter(Boolean);
};

describe('reader TTS traversal', () => {
  describe('text normalization', () => {
    const tts = loadTtsTraversal(element('div'));

    it.each([
      ['"Hello world."', 'Hello world.'],
      ["'Hello world.'", 'Hello world.'],
      ['“Hello world.”', 'Hello world.'],
      ['‘Hello world.’', 'Hello world.'],
    ])('removes surrounding quotes from %s', (input, expected) => {
      expect(tts.normalizeText(input)).toBe(expected);
    });

    it('removes quotes after trimming surrounding whitespace', () => {
      expect(tts.normalizeText('  “Hello   world.”\n')).toBe('Hello world.');
    });

    it('preserves quotes within a paragraph', () => {
      expect(tts.normalizeText('He said “hello” before leaving.')).toBe(
        'He said “hello” before leaving.',
      );
    });

    it.each(['---', '————', '— — —', '−−−', '⁓⁓⁓', '⸺⸺⸺', '⸻⸻⸻'])(
      'skips dash-only divider %s',
      input => {
        expect(tts.normalizeText(input)).toBe('');
      },
    );

    it.each(['—', '— Hello', 'Wait---what?'])(
      'preserves prose punctuation %s',
      input => {
        expect(tts.normalizeText(input)).toBe(input);
      },
    );
  });

  describe('symbol stripping (issue 2063)', () => {
    const tts = loadTtsTraversal(element('div'));

    it('strips brackets from system status text but keeps the words', () => {
      expect(tts.normalizeText('[Ding! Host has connected.]')).toBe(
        'Ding! Host has connected.',
      );
    });

    it('keeps a meaningful question mark in hidden-status markers', () => {
      expect(tts.normalizeText('[?]')).toBe('?');
    });

    it.each([
      ['Success rate 99%', 'Success rate 99%'],
      ['$50', '$50'],
      ['ATK +5', 'ATK +5'],
      ['HP 100/100', 'HP 100/100'],
      ['Tom & Jerry', 'Tom & Jerry'],
      ['@reader', '@reader'],
      ['ユーザー＠example', 'ユーザー＠example'],
      // @ survives; the pre-existing prose-dot spacing still applies.
      ['reader@example.com', 'reader@example. com'],
    ])('preserves meaning-bearing symbols in %s', (input, expected) => {
      expect(tts.normalizeText(input)).toBe(expected);
    });

    it.each([
      ['["Status"]', 'Status'],
      ['[“Skill acquired”]', 'Skill acquired'],
    ])('strips quotes exposed by bracket removal in %s', (input, expected) => {
      expect(tts.normalizeText(input)).toBe(expected);
    });

    it('preserves CJK sentence boundaries', () => {
      expect(tts.normalizeText('你好。再见。')).toBe('你好。再见。');
    });

    it('preserves other meaning-bearing glyphs and CJK punctuation', () => {
      expect(tts.normalizeText('It is 36°')).toBe('It is 36°');
      expect(tts.normalizeText('§ 12')).toBe('§ 12');
      expect(tts.normalizeText('a · b')).toBe('a · b');
      expect(tts.normalizeText('「你好，世界。」')).toBe('你好，世界。');
    });

    it.each([
      ['【Status Window】', 'Status Window'],
      ['（注）【第12章】', '注 第12章'],
      ['『再见！』他说。', '再见！ 他说。'],
      ['【】「」', ''],
    ])('drops CJK bracket and quote wrappers in %s', (input, expected) => {
      expect(tts.normalizeText(input)).toBe(expected);
    });

    it.each([
      ['€50', '€50'],
      ['¥5000', '¥5000'],
      ['3×4', '3×4'],
      ['10÷2', '10÷2'],
      ['HP<30%', 'HP<30%'],
      ['a>b', 'a>b'],
      ['HP≤30%', 'HP≤30%'],
      ['a≥b', 'a≥b'],
      ['a≈b', 'a≈b'],
      ['a≠b', 'a≠b'],
      ['ATK ±5', 'ATK ±5'],
      ['50‰', '50‰'],
      ['５＋３', '５＋３'],
      ['１００／１００', '１００／１００'],
      ['５０％', '５０％'],
      ['＆', '＆'],
      ['￥5000', '￥5000'],
      ['＄50', '＄50'],
      ['LV.10〜20', 'LV. 10〜20'],
      ['10～20', '10～20'],
      ['√9', '√9'],
      ['1⁄2', '1⁄2'],
      ['3⋅5', '3⋅5'],
      ['50‱', '50‱'],
      ['5′10″', '5′10″'],
      ['HP ∞', 'HP ∞'],
    ])(
      'preserves sibling currencies, relations, and fullwidth math in %s',
      (input, expected) => {
        expect(tts.normalizeText(input)).toBe(expected);
      },
    );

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
    ])(
      'strips angle brackets only when they wrap a label in %s',
      (input, expected) => {
        expect(tts.normalizeText(input)).toBe(expected);
      },
    );

    it.each([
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
    ])('removes only decoration in %s', (input, expected) => {
      expect(tts.normalizeText(input)).toBe(expected);
    });

    it('strips asterisk emphasis but keeps the word', () => {
      expect(tts.normalizeText('*Important* announcement')).toBe(
        'Important announcement',
      );
    });

    it('strips bullets and decorative glyphs', () => {
      expect(tts.normalizeText('• First item')).toBe('First item');
      expect(tts.normalizeText('❖ ✦ ★ Chapter 12 ★ ✦ ❖')).toBe('Chapter 12');
    });

    it('folds ellipses marking hesitation or silence into a pause', () => {
      expect(tts.normalizeText('He hesitated... then spoke.')).toBe(
        'He hesitated… then spoke.',
      );
    });

    it('drops symbol-only paragraphs from the queue', () => {
      expect(tts.normalizeText('✦✦✦')).toBe('');
      expect(tts.normalizeText('***')).toBe('');
    });

    it.each([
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
    ])(
      'keeps sentence punctuation from other scripts in %s',
      (input, expected) => {
        expect(tts.normalizeText(input)).toBe(expected);
      },
    );
  });

  it('queues paragraphs wrapped in spans only once', () => {
    const chapter = element(
      'div',
      element('p', element('span', text('First paragraph'))),
      element('p', element('span', text('Second paragraph'))),
    );

    expect(getQueuedText(chapter)).toEqual([
      'First paragraph',
      'Second paragraph',
    ]);
  });

  it('does not queue nested formatting separately from its paragraph', () => {
    const chapter = element(
      'div',
      element(
        'p',
        element('span', text('Text with '), element('em', text('emphasis'))),
      ),
    );

    expect(getQueuedText(chapter)).toEqual(['Text with emphasis']);
  });

  it('queues the whole paragraph around a footnote marker', () => {
    const chapter = element(
      'div',
      element(
        'p',
        text('Text before'),
        element('sup', element('a', text('[1]'))),
        text(' and after the footnote'),
      ),
      element('p', text('Next paragraph')),
    );

    expect(getQueuedText(chapter)).toEqual([
      'Text before 1 and after the footnote',
      'Next paragraph',
    ]);
  });

  it('preserves separate paragraphs that intentionally have identical text', () => {
    const chapter = element(
      'div',
      element('p', element('span', text('Repeated paragraph'))),
      element('p', element('span', text('Repeated paragraph'))),
    );

    expect(getQueuedText(chapter)).toEqual([
      'Repeated paragraph',
      'Repeated paragraph',
    ]);
  });

  it('continues through non-readable containers to separate paragraphs', () => {
    const chapter = element(
      'div',
      element(
        'section',
        element('p', text('First paragraph')),
        element('p', text('Second paragraph')),
      ),
    );

    expect(getQueuedText(chapter)).toEqual([
      'First paragraph',
      'Second paragraph',
    ]);
  });

  it('does not queue dash-only divider paragraphs', () => {
    const chapter = element(
      'div',
      element('p', text('First paragraph')),
      element('p', text('----------------')),
      element('p', text('Second paragraph')),
    );

    expect(getQueuedText(chapter)).toEqual([
      'First paragraph',
      'Second paragraph',
    ]);
  });

  it('reattaches reader controls to an active native session', () => {
    const chapter = element(
      'div',
      element('p', text('First paragraph')),
      element('p', text('Second paragraph')),
    );
    const postedEvents: TtsPostEvent[] = [];
    const tts = loadTtsTraversal(chapter, postedEvents);

    tts.setPlaybackState('playing');

    expect(tts.started).toBe(true);
    expect(tts.totalElements).toBe(2);
    expect(tts.textQueue).toEqual(['First paragraph', 'Second paragraph']);

    tts.pause();
    tts.next();
    tts.previous();
    tts.setPlaybackState('paused');
    tts.resume();

    expect(postedEvents).toEqual([
      { type: 'tts-command', data: { command: 'pause' } },
      { type: 'tts-command', data: { command: 'next' } },
      { type: 'tts-command', data: { command: 'previous' } },
      { type: 'tts-command', data: { command: 'play' } },
    ]);
    expect(postedEvents).not.toContainEqual(
      expect.objectContaining({ type: 'tts-queue' }),
    );
  });

  it('starts a new queue after the app stops speech', () => {
    const tts = loadTtsTraversal(
      element('div', element('p', text('First paragraph'))),
    );
    tts.setPlaybackState('playing');

    // The app stopped speech, for example when a link opened a novel.
    tts.setPlaybackState('idle');

    // Play resumes a started queue, which the native player no longer has.
    expect(tts.started).toBe(false);
  });

  it('does not reattach from stale progress after the native session stops', () => {
    const tts = loadTtsTraversal(
      element('div', element('p', text('First paragraph'))),
    );

    tts.setActiveIndex(0);

    expect(tts.started).toBe(false);
    expect(tts.totalElements).toBe(0);
    expect(tts.textQueue).toEqual([]);
  });
});
