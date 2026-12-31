import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildCustomJSScript } from '../readerShell';

/**
 * Loads the real reader page scripts into jsdom. jsdom has no layout engine,
 * so the few measurements the reader takes are stubbed with fixed sizes.
 */

type Posted = { type: string; data?: unknown; chapterId?: number };

type ReaderWindow = Window & {
  reader: any;
  tts: any;
  pageReader: any;
  readerSearch: any;
  continuousScroll: any;
  textRemover: any;
};

const SCRIPTS = [
  'icons.js',
  'van.js',
  'text-vibe.js',
  'core.js',
  'search.js',
  'index.js',
  'textRemover.js',
].map(file =>
  readFileSync(join(process.cwd(), 'assets/reader/js', file), 'utf8'),
);

const VIEWPORT = { width: 400, height: 800 };
const CHAPTER_HEIGHT = 10000;

const makeChapter = (id: number, progress: number) => ({
  id,
  novelId: 1,
  name: `Chapter ${id}`,
  progress,
  path: `/chapter-${id}`,
});

const strings = {
  finished: 'Finished',
  noNextChapter: 'No next chapter',
  removeText: 'Remove',
  replaceText: 'Replace',
};

const settle = (window: ReaderWindow, ms = 40) =>
  new Promise<void>(resolve => window.setTimeout(resolve, ms));

const loadReader = async ({
  pageReader = false,
  customJS = '',
  bionicReading = false,
}: {
  pageReader?: boolean;
  customJS?: string;
  bionicReading?: boolean;
} = {}) => {
  const posted: Posted[] = [];
  const scrollCalls: number[] = [];
  const listenerCount = { value: 0 };
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('error', error => errors.push(error));
  virtualConsole.on('jsdomError', error => {
    // jsdom has no parser for `@scope`.
    if (!/parse CSS stylesheet/.test(error.message)) {
      errors.push(error);
    }
  });
  const chapter = makeChapter(1, 50);

  const dom = new JSDOM(
    `<!DOCTYPE html><html><head>
      <meta name="viewport" content="width=device-width">
    </head><body>
      <div class="transition-chapter">${chapter.name}</div>
      <div id="LNReader-chapter"><p>First chapter</p></div>
      <div id="reader-ui"></div>
      <script>
        var initialPageReaderConfig = { nextChapterScreenVisible: false };
        var initialReaderConfig = ${JSON.stringify({
          readerSettings: { theme: '#000', fontFamily: '', tts: {} },
          chapterGeneralSettings: {
            pageReader,
            bionicReading,
            TTSEnable: true,
            verticalSeekbar: true,
          },
          novel: { id: 1, name: 'Novel' },
          chapter,
          batteryLevel: 1,
          autoSaveInterval: 2222,
          DEBUG: false,
          strings,
        })};
      </script>
      ${SCRIPTS.map(code => `<script>${code}</script>`).join('\n')}
      ${buildCustomJSScript(customJS)}
    </body></html>`,
    {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse(window) {
        const win = window as any;
        win.ReactNativeWebView = {
          postMessage: (message: string) => posted.push(JSON.parse(message)),
        };
        win.ResizeObserver = class {
          observe() {}
          disconnect() {}
        };
        win.FontFace = class {
          load() {
            return Promise.resolve(this);
          }
        };
        Object.defineProperty(win.document, 'fonts', {
          value: {
            ready: Promise.resolve(),
            add() {},
            delete() {},
            forEach() {},
          },
        });
        Object.defineProperty(win, 'innerWidth', { value: VIEWPORT.width });
        Object.defineProperty(win, 'innerHeight', { value: VIEWPORT.height });
        Object.defineProperty(win, 'scrollY', { value: 0, writable: true });
        win.scrollTo = ({ top }: { top: number }) => {
          scrollCalls.push(top);
          win.scrollY = Math.max(0, top);
        };
        win.scrollBy = () => {};
        win.Element.prototype.scrollIntoView = () => {};
        const isChapter = (el: Element) => el.id === 'LNReader-chapter';
        Object.defineProperty(win.HTMLElement.prototype, 'scrollHeight', {
          get() {
            return isChapter(this) ? CHAPTER_HEIGHT : 0;
          },
        });
        Object.defineProperty(win.HTMLElement.prototype, 'scrollWidth', {
          get() {
            // Five pages worth of columns in page reader mode.
            return isChapter(this) ? VIEWPORT.width * 5 : 0;
          },
        });
        Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', {
          get() {
            return isChapter(this) ? VIEWPORT.width : 0;
          },
        });
        for (const target of [win, win.document]) {
          const add = target.addEventListener.bind(target);
          target.addEventListener = (...args: any[]) => {
            listenerCount.value++;
            return add(...args);
          };
        }
      },
    },
  );

  const window = dom.window as unknown as ReaderWindow;
  await settle(window);

  const setChapter = async (
    id: number,
    progress: number,
    html: string,
    nextChapterScreenVisible = false,
  ) => {
    window.reader.setChapter({
      chapter: makeChapter(id, progress),
      novel: { id: 1, name: 'Novel' },
      html,
      strings: { ...strings, finished: `Finished: Chapter ${id}` },
      nextChapterScreenVisible,
    });
    await settle(window);
  };

  return {
    window,
    posted,
    scrollCalls,
    listenerCount,
    setChapter,
    chapterElement: () =>
      window.document.querySelector('#LNReader-chapter') as HTMLElement,
    transition: () =>
      window.document.querySelector('.transition-chapter') as HTMLElement & {
        innerText: string;
      },
    close: () => {
      dom.window.close();
      expect(errors).toEqual([]);
    },
  };
};

const restoredTop = (progress: number) =>
  (CHAPTER_HEIGHT * progress) / 100 - VIEWPORT.height;

it('accepts a shorter horizontal swipe without treating diagonal scrolling as navigation', async () => {
  const page = await loadReader();
  const { reader, document } = page.window;
  reader.generalSettings.val = {
    ...reader.generalSettings.val,
    swipeGestures: true,
  };
  const swipe = (endY: number) => {
    for (const [type, screenX, screenY] of [
      ['touchstart', 300, 250],
      ['touchend', 180, endY],
    ] as const) {
      const event = document.createEvent('Event');
      event.initEvent(type, true, true);
      Object.defineProperty(event, 'changedTouches', {
        value: [{ screenX, screenY }],
      });
      page.chapterElement().dispatchEvent(event);
    }
  };

  swipe(335);
  expect(page.posted).not.toContainEqual({ type: 'next' });
  swipe(260);
  expect(page.posted).toContainEqual({ type: 'next' });
  page.close();
});

describe('reader seekbar', () => {
  it('reaches 100 percent when the chapter-ending controls are in view', async () => {
    const { window, scrollCalls, close } = await loadReader();
    const { document } = window;
    const { Event } = document.defaultView!;
    window.reader.setAdjacentChapters({
      nextChapter: makeChapter(2, 0),
      strings: { nextChapter: 'Next chapter' },
    });
    const documentHeight = CHAPTER_HEIGHT + 160;
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: documentHeight,
    });
    window.scrollTo({ top: restoredTop(100) });
    window.dispatchEvent(new Event('scroll'));
    await settle(window);

    expect(document.getElementById('reader-percentage')?.textContent).toBe(
      '98%',
    );

    const slider = document.getElementById('scrollbar-slider')!;
    Object.defineProperty(slider, 'clientHeight', { value: 100 });
    const thumb = document.getElementById('scrollbar-thumb-wrapper')!;
    thumb.dispatchEvent(new Event('touchstart'));
    thumb.dispatchEvent(
      Object.assign(new Event('touchmove'), {
        changedTouches: [{ clientY: 100 }],
      }),
    );
    thumb.dispatchEvent(new Event('touchend'));
    window.dispatchEvent(new Event('scroll'));
    await settle(window);

    expect(scrollCalls.at(-1)).toBe(documentHeight - VIEWPORT.height);
    expect(document.getElementById('reader-percentage')?.textContent).toBe(
      '100%',
    );
    const nextButton =
      document.querySelector<HTMLButtonElement>('.next-button');
    expect(nextButton?.textContent).toBe('Next chapter');
    close();
  });
});

describe('reader glossary', () => {
  it('opens the original term and reapplies edits from unchanged source text', async () => {
    const page = await loadReader();
    const { reader } = page.window;
    await page.setChapter(2, 0, '<p title="Lin">Lin and Fan</p>');
    reader.setGlossary({
      pattern: 'Lin|Fan',
      entries: [
        ['Lin', 'Lee'],
        ['Fan', 'Lee'],
      ],
    });
    await settle(page.window);
    const terms = page
      .chapterElement()
      .querySelectorAll<HTMLElement>('[data-ln-term]');
    expect(Array.from(terms, term => term.textContent)).toEqual(['Lee', 'Lee']);
    terms[1].click();
    expect(page.posted.at(-1)).toMatchObject({
      type: 'text-action',
      data: { glossary: 'Fan' },
    });
    reader.setGlossary({
      pattern: 'Lin|Fan',
      entries: [
        ['Lin', ''],
        ['Fan', '<b>Lin</b>'],
      ],
    });
    await settle(page.window);
    expect(page.chapterElement().textContent).toBe(' and <b>Lin</b>');
    expect(page.chapterElement().querySelector('b')).toBeNull();
    expect(page.chapterElement().querySelector('p')?.title).toBe('Lin');
    reader.setGlossary({ pattern: '', entries: [] });
    await settle(page.window);
    expect(page.chapterElement().textContent).toBe('Lin and Fan');
    expect(page.chapterElement().querySelector('[data-ln-term]')).toBeNull();
    page.close();
  });

  it('updates every loaded chapter and keeps edits on chapter swaps', async () => {
    const page = await loadReader();
    const { reader, continuousScroll } = page.window as ReaderWindow & {
      continuousScroll: any;
    };
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 1,
      chapter: makeChapter(2, 0),
      html: '<p>Second chapter</p>',
    });
    reader.setGlossary({ pattern: 'chapter', entries: [['chapter', 'part']] });
    await settle(page.window);
    expect(
      page.window.document.querySelectorAll('[data-ln-term]'),
    ).toHaveLength(2);
    await page.setChapter(3, 0, '<p>Third chapter</p>');
    expect(page.chapterElement().textContent).toBe('Third part');
    page.close();
  });

  it('keeps glossary markup out of the source when text is removed', async () => {
    const page = await loadReader();
    const { reader } = page.window;
    await page.setChapter(2, 0, '<p>Lin met Fan. [ads]</p>');
    reader.setGlossary({ pattern: 'Lin', entries: [['Lin', 'Rin']] });
    await settle(page.window);

    (page.window as any).textRemover.performRemove(' [ads]');
    await settle(page.window);

    expect(page.chapterElement().textContent).toBe('Rin met Fan.');
    expect(reader.segments[0].rawHTML).toBe('<p>Lin met Fan.</p>');
    reader.setGlossary({ pattern: '', entries: [] });
    await settle(page.window);
    expect(page.chapterElement().textContent).toBe('Lin met Fan.');
    page.close();
  });

  it('stops speech and re-runs custom JS when the chapter is re-rendered', async () => {
    const page = await loadReader({
      customJS: `window.lnApplyCustomJS = (el = document.querySelector('#LNReader-chapter')) => {
        el.innerHTML = el.innerHTML.replace('Fan', 'FAN');
      };`,
    });
    const { reader, tts } = page.window;
    await page.setChapter(2, 0, '<p>Lin met Fan. [ads]</p>');
    // jsdom has no innerText, so the queue cannot be built; mark it started.
    tts.started = true;

    reader.setGlossary({ pattern: 'Lin', entries: [['Lin', 'Rin']] });
    await settle(page.window);

    expect(page.chapterElement().textContent).toBe('Rin met FAN. [ads]');
    expect(tts.started).toBe(false);
    expect(page.posted).toContainEqual({
      type: 'tts-command',
      data: { command: 'stop' },
    });

    (page.window as any).textRemover.performRemove(' [ads]');
    expect(page.chapterElement().textContent).toBe('Rin met FAN.');
    page.close();
  });

  it('gives custom JS each loaded chapter and edits the text it produced', async () => {
    const page = await loadReader({
      customJS: `window.lnApplyCustomJS = (el, chapter) => {
        el.innerHTML = el.innerHTML.replace('Fan', 'FAN ' + chapter.name);
      };`,
    });
    const { reader, continuousScroll } = page.window as ReaderWindow & {
      continuousScroll: any;
    };
    await page.setChapter(2, 0, '<p>Lin met Fan</p>');
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html: '<p>Lin saw Fan</p>',
    });
    const [first, second] = reader.segments.map(
      (segment: { element: HTMLElement }) => segment.element,
    );

    reader.setGlossary({ pattern: 'Lin', entries: [['Lin', 'Rin']] });
    await settle(page.window);
    expect(first.textContent).toBe('Rin met FAN Chapter 2');
    expect(second.textContent).toBe('Rin saw FAN Chapter 3');

    (page.window as any).textRemover.performReplace('FAN', 'Fang');
    expect(first.textContent).toBe('Rin met Fang Chapter 2');
    expect(reader.segments[0].rawHTML).toBe('<p>Lin met Fan</p>');

    reader.setGlossary({ pattern: '', entries: [] });
    await settle(page.window);
    expect(second.textContent).toBe('Lin saw Fang Chapter 3');
    page.close();
  });

  it('sends the original term when a replacement is selected', async () => {
    const page = await loadReader();
    const { reader, document } = page.window;
    const win = page.window as unknown as typeof globalThis;
    // jsdom does no layout; the selection bar only needs a rectangle.
    win.Range.prototype.getBoundingClientRect = () =>
      ({ top: 0, height: 10 }) as DOMRect;
    await page.setChapter(2, 0, '<p>Lin met Lin Fan.</p>');
    reader.setGlossary({
      pattern: 'Lin Fan|Lin',
      entries: [
        ['Lin Fan', 'Rin Fan'],
        ['Lin', 'Rin'],
      ],
    });
    await settle(page.window);
    const [lin, linFan] = page
      .chapterElement()
      .querySelectorAll<HTMLElement>('[data-ln-term]');
    const select = (range: Range, button: string) => {
      const selection = page.window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new win.Event('selectionchange'));
      Array.from(document.querySelectorAll('#text-selection-ui button'))
        .find(b => b.textContent === button)!
        .dispatchEvent(new win.MouseEvent('click'));
      return page.posted.at(-1);
    };

    const word = document.createRange();
    word.selectNodeContents(lin.firstChild!);
    expect(select(word, 'Remove')).toMatchObject({ data: { remove: 'Lin' } });

    const sentence = document.createRange();
    sentence.setStartBefore(lin);
    sentence.setEndAfter(linFan);
    expect(select(sentence, 'Replace')).toMatchObject({
      data: { replace: 'Lin met Lin Fan' },
    });
    page.close();
  });
});

describe('reader.setChapter', () => {
  it('bolds word prefixes without changing HTML tags, attributes, comments, or entities', async () => {
    const page = await loadReader({ bionicReading: true });

    await page.setChapter(
      2,
      0,
      '<p title="chapter title">First &amp; second <!-- keep comment --> <em>third</em> &#169; fourth</p>',
    );

    expect(page.chapterElement().innerHTML).toBe(
      '<p title="chapter title"><b>Fir</b>st &amp; <b>seco</b>nd <!-- keep comment --> <em><b>thi</b>rd</em> © <b>four</b>th</p>',
    );
    page.close();
  });

  it('replaces the chapter and restores its reading position', async () => {
    const page = await loadReader();
    expect(page.scrollCalls.at(-1)).toBe(restoredTop(50));

    const changes: unknown[] = [];
    page.window.document.addEventListener('ln:chapter-change', e =>
      changes.push((e as CustomEvent).detail.chapter.id),
    );
    await page.setChapter(2, 30, '<p>Second chapter</p>');

    expect(page.chapterElement().innerHTML).toBe('<p>Second chapter</p>');
    expect(page.transition().innerText).toBe('Chapter 2');
    expect(page.window.reader.chapter.id).toBe(2);
    expect(page.window.reader.strings.finished).toBe('Finished: Chapter 2');
    expect(page.window.reader.nextChapter).toBeUndefined();
    expect(page.scrollCalls.at(-1)).toBe(restoredTop(30));
    expect(changes).toEqual([2]);
    expect(page.posted).toContainEqual({ type: 'chapter-shown', chapterId: 2 });
    expect(page.window.document.body.textContent).toContain(
      'Finished: Chapter 2',
    );
    page.close();
  });

  it('drops the chapters infinite scrolling appended', async () => {
    const page = await loadReader();
    const { continuousScroll, document } = page.window;
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 1,
      chapter: makeChapter(2, 0),
      html: '<p>Appended chapter</p>',
    });
    expect(page.window.reader.segments).toHaveLength(2);
    continuousScroll.status.val = 'loading';

    await page.setChapter(5, 0, '<p>Fifth chapter</p>');

    expect(
      document.querySelectorAll(
        '.LNReader-chapter-continued, .continuous-chapter-divider',
      ),
    ).toHaveLength(0);
    expect(page.window.reader.segments).toHaveLength(1);
    expect(page.window.reader.segments[0].chapter.id).toBe(5);
    expect(page.window.reader.chapterElement).toBe(page.chapterElement());
    expect(page.chapterElement().innerHTML).toBe('<p>Fifth chapter</p>');
    expect(continuousScroll.status.val).toBe('idle');
    page.close();
  });

  // Intent: styling inside a chapter affects only that chapter. jsdom does not
  // apply `@scope`, so this covers the rules the page is given; how they render
  // needs a WebView.
  it('limits the styles a chapter carries to that chapter', async () => {
    const page = await loadReader({ customJS: 'html = `<hr>${html}`;' });
    const { continuousScroll, document, reader, textRemover } = page.window;
    (page.window as any).CSSScopeRule = class {};
    const scopes = () =>
      [...document.querySelectorAll<HTMLElement>('[data-chapter-id]')].map(
        element => [
          element.dataset.chapterId,
          ...[...element.querySelectorAll('style')].map(style =>
            style.textContent!.replace(/\s+/g, ' '),
          ),
        ],
      );
    const second =
      '@scope ([data-chapter-id="2"]) { p {font-size: 24px;} ' +
      ':where(:scope), :where(:scope) p, .body {color: red;} }';
    const third =
      '@scope ([data-chapter-id="3"]) { @media all {:where(:scope) {--gap: 1px;}} :where(:scope) p {margin: 0;} }';

    await page.setChapter(
      2,
      0,
      '<style>p { font-size: 24px } body, html > body p, .body { color: red }</style><p>Two</p>',
    );
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html: '<style>@media all { :root { font-size: 10px; --gap: 1px } } html p { margin: 0 }</style><br><p>Three</p>',
    });
    expect(scopes()).toEqual([
      ['2', second],
      ['3', third],
    ]);

    // Text removal and a text option each write the chapters again.
    textRemover.performRemove('Two');
    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      removeExtraParagraphSpacing: true,
    };
    await settle(page.window);
    expect(document.querySelector('br')).toBeNull();
    expect(scopes()).toEqual([
      ['2', second],
      ['3', third],
    ]);

    // Paged mode moves the current chapter into the page's own element.
    continuousScroll.activeIndex = 1;
    continuousScroll.collapse();
    expect(scopes()).toEqual([['3', third]]);
    page.close();
  });

  // Intent: limiting a chapter's styles must not blank its later pages in paged
  // mode or lose a stylesheet it imports.
  it('keeps the reader layout and imports of a chapter with its own styles', async () => {
    const page = await loadReader();
    (page.window as any).CSSScopeRule = class {};

    await page.setChapter(
      2,
      0,
      '<style>@import url("https://example.com/a.css"); body { overflow: hidden !important; height: 50px !important; color: red !important }</style>',
    );

    expect(
      page
        .chapterElement()
        .querySelector('style')!
        .textContent!.replace(/\s+/g, ' '),
    ).toBe(
      '@import url(https://example.com/a.css); @scope ([data-chapter-id="2"]) { ' +
        ':where(:scope) {overflow: hidden; height: 50px; color: red !important;} }',
    );
    page.close();
  });

  // Intent: rewriting a chapter's styles must not let it run scripts. Browsers
  // decode CSS escapes when they write rules out and jsdom does not, so an SVG
  // style supplies the decoded text.
  it('never writes a closing tag into the styles a chapter carries', async () => {
    const page = await loadReader();
    (page.window as any).CSSScopeRule = class {};

    await page.setChapter(
      2,
      0,
      '<svg><style>p::before { content: "&lt;/STYLE&gt;" }</style></svg>',
    );

    expect(page.chapterElement().querySelector('style')!.textContent).toContain(
      'content: "<\\/STYLE>"',
    );
    page.close();
  });

  it('never saves progress of the replaced chapter under the new one', async () => {
    const page = await loadReader({ pageReader: true });
    page.window.reader.setAdjacentChapters({
      nextChapter: makeChapter(2, 0),
    });
    // Paging past the last page schedules a delayed request for the next
    // chapter; a chapter swapped in meanwhile must cancel it.
    page.window.pageReader.movePage(page.window.pageReader.totalPages.val);
    await page.setChapter(3, 0, '<p>Third chapter</p>');
    await settle(page.window, 250);

    expect(page.posted.filter(event => event.type === 'next')).toEqual([]);

    page.posted.length = 0;
    page.window.pageReader.movePage(3);
    expect(page.posted).toContainEqual({
      type: 'save',
      data: 80,
      chapterId: 3,
    });
    page.close();
  });

  it('tags scroll-mode saves with the chapter on screen', async () => {
    const page = await loadReader();
    await page.setChapter(2, 10, '<p>Second chapter</p>');
    page.posted.length = 0;

    page.window.document.onscrollend?.({} as Event);

    expect(page.posted).toContainEqual(
      expect.objectContaining({ type: 'save', chapterId: 2 }),
    );
    page.close();
  });

  it('paginates the new chapter at its saved page in page reader mode', async () => {
    const page = await loadReader({ pageReader: true });
    expect(page.window.pageReader.totalPages.val).toBe(5);

    await page.setChapter(2, 50, '<p>Second chapter</p>');

    // round(5 pages * 50%) - 1
    expect(page.window.pageReader.page.val).toBe(2);
    expect(page.chapterElement().style.transform).toBe('translateX(-200%)');
    expect(page.window.pageReader.chapterEndingVisible.val).toBe(false);
    page.close();
  });

  it('keeps the next-chapter screen up when the app asks for it', async () => {
    const page = await loadReader({ pageReader: true });

    await page.setChapter(2, 50, '<p>Second chapter</p>', true);

    expect(page.window.pageReader.chapterEndingVisible.val).toBe(true);
    expect(page.window.pageReader.page.val).toBe(0);
    expect(page.chapterElement().style.transform).toBe('');
    page.close();
  });

  it('resets TTS and search state that pointed into the old chapter', async () => {
    const page = await loadReader();
    page.window.tts.setPlaybackState('playing');
    page.window.tts.setActiveIndex(0);
    page.window.readerSearch.query = 'chapter';
    page.window.readerSearch.index = 0;

    await page.setChapter(2, 0, '<p>Second chapter</p>');

    expect(page.window.tts.started).toBe(false);
    expect(page.window.tts.currentElement).toBe(page.chapterElement());
    expect(page.window.readerSearch.query).toBe('');
    expect(page.window.readerSearch.index).toBe(-1);
    // Resetting must not tell the app to stop TTS: auto page advance keeps
    // playing across the chapter change.
    expect(page.posted).not.toContainEqual(
      expect.objectContaining({ type: 'tts-command' }),
    );
    page.close();
  });

  it('provides the rendered chapter name to Custom JS', async () => {
    const page = await loadReader({
      customJS: 'html = `<h4>${chapterName}</h4>${html}`;',
    });
    const { continuousScroll, document, reader } = page.window;

    expect(page.chapterElement().querySelector('h4')?.textContent).toBe(
      'Chapter 1',
    );

    await page.setChapter(2, 0, '<p>Second chapter</p>');

    expect(page.chapterElement().innerHTML).toBe(
      '<h4>Chapter 2</h4><p>Second chapter</p>',
    );
    expect(reader.rawHTML).toBe('<p>Second chapter</p>');

    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html: '<p>Third chapter</p>',
    });

    expect(
      document.querySelector('.LNReader-chapter-continued')?.innerHTML,
    ).toBe('<h4>Chapter 3</h4><p>Third chapter</p>');
    expect(reader.chapter.id).toBe(2);
    page.close();
  });

  it('reports a failed swap so the app can reload the page', async () => {
    const page = await loadReader();

    page.window.reader.setChapter({ chapter: null });

    expect(page.posted).toContainEqual(
      expect.objectContaining({ type: 'chapter-swap-failed' }),
    );
    page.close();
  });

  it('reports a failed scroll restore without marking the chapter shown', async () => {
    const page = await loadReader();
    const refresh = page.window.reader.refresh;
    page.window.reader.refresh = () => {
      page.window.reader.refresh = refresh;
      throw new Error('Layout failed');
    };

    await page.setChapter(2, 30, '<p>Second chapter</p>');

    expect(page.posted).toContainEqual({
      type: 'chapter-swap-failed',
      chapterId: 2,
      error: 'Layout failed',
    });
    expect(page.posted).not.toContainEqual({
      type: 'chapter-shown',
      chapterId: 2,
    });
    page.close();
  });

  it('does not add listeners per chapter', async () => {
    const page = await loadReader();
    const listenersAfterLoad = page.listenerCount.value;

    for (let id = 2; id < 27; id++) {
      await page.setChapter(id, id % 100, `<p>Chapter ${id}</p>`);
    }

    expect(page.listenerCount.value).toBe(listenersAfterLoad);
    expect(
      page.posted.filter(event => event.type === 'chapter-shown'),
    ).toHaveLength(25);
    page.close();
  });
});
