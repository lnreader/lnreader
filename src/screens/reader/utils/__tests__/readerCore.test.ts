import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildCustomJSScript } from '../readerShell';
import { sanitizeChapterText } from '../sanitizeChapterText';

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
  removeExtraParagraphSpacing = false,
  initialHtml = '<p>First chapter</p>',
}: {
  pageReader?: boolean;
  customJS?: string;
  bionicReading?: boolean;
  removeExtraParagraphSpacing?: boolean;
  initialHtml?: string;
} = {}) => {
  const posted: Posted[] = [];
  const scrollCalls: number[] = [];
  const listenerCount = { value: 0 };
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('error', error => errors.push(error));
  virtualConsole.on('jsdomError', error => errors.push(error));
  const chapter = makeChapter(1, 50);

  const dom = new JSDOM(
    `<!DOCTYPE html><html><head>
      <meta name="viewport" content="width=device-width">
    </head><body>
      <div class="transition-chapter">${chapter.name}</div>
      <div id="LNReader-chapter">${initialHtml}</div>
      <div id="reader-ui"></div>
      <script>
        var initialPageReaderConfig = { nextChapterScreenVisible: false };
        var initialReaderConfig = ${JSON.stringify({
          readerSettings: { theme: '#000', fontFamily: '', tts: {} },
          chapterGeneralSettings: {
            pageReader,
            bionicReading,
            removeExtraParagraphSpacing,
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

describe('remove extra paragraph spacing', () => {
  const sanitize = (source: string) =>
    sanitizeChapterText('plugin', 'Novel', 'Chapter', source);

  const spacedChapters = [
    ['single br', '<p>One</p><br><p>Two</p>', '<p>One</p><p>Two</p>'],
    ['double br', '<p>One</p><br><br><p>Two</p>', '<p>One</p><p>Two</p>'],
    ['triple br', '<p>One</p><br><br><br><p>Two</p>', '<p>One</p><p>Two</p>'],
    [
      'nbsp paragraph',
      '<p>One</p><p>&nbsp;</p><p>Two</p>',
      '<p>One</p><p></p><p>Two</p>',
    ],
    ['bare nbsp', '<p>One</p>&nbsp;<p>Two</p>', '<p>One</p><p>Two</p>'],
    [
      'br paragraph',
      '<p>One</p><p><br></p><p>Two</p>',
      '<p>One</p><p></p><p>Two</p>',
    ],
    [
      'zero-width paragraph',
      '<p>One</p><p>\u200b</p><p>Two</p>',
      '<p>One</p><p></p><p>Two</p>',
    ],
    ['bare zero-width', '<p>One</p>\u200b<p>Two</p>', '<p>One</p><p>Two</p>'],
  ] as const;

  it.each(spacedChapters)(
    'removes %s spacing from a swapped chapter',
    async (_, source, expected) => {
      const page = await loadReader({ removeExtraParagraphSpacing: true });

      await page.setChapter(2, 0, sanitize(source));

      expect(page.chapterElement().innerHTML).toBe(expected);
      page.close();
    },
  );

  it.each(spacedChapters)(
    'toggles %s spacing on, off, and back on in a swapped chapter',
    async (_, source, expected) => {
      const page = await loadReader();
      const { reader } = page.window;

      await page.setChapter(2, 0, sanitize(source));
      const originalHtml = page.chapterElement().innerHTML;
      expect(originalHtml).not.toBe(expected);

      reader.generalSettings.val = {
        ...reader.generalSettings.val,
        removeExtraParagraphSpacing: true,
      };
      await settle(page.window);
      expect(page.chapterElement().innerHTML).toBe(expected);

      reader.generalSettings.val = {
        ...reader.generalSettings.val,
        removeExtraParagraphSpacing: false,
      };
      await settle(page.window);
      expect(page.chapterElement().innerHTML).toBe(originalHtml);

      reader.generalSettings.val = {
        ...reader.generalSettings.val,
        removeExtraParagraphSpacing: true,
      };
      await settle(page.window);
      expect(page.chapterElement().innerHTML).toBe(expected);
      page.close();
    },
  );

  it('removes extra spacing from a chapter appended by infinite scrolling', async () => {
    const page = await loadReader({ removeExtraParagraphSpacing: true });
    const { continuousScroll, document } = page.window;
    continuousScroll.status.val = 'loading';

    continuousScroll.append({
      afterChapterId: 1,
      chapter: makeChapter(2, 0),
      html: sanitize('<p>One</p><br><br><p>&nbsp;</p><p>\u200b</p><p>Two</p>'),
    });

    expect(
      document.querySelector('.LNReader-chapter-continued')?.innerHTML,
    ).toBe('<p>One</p><p></p><p></p><p>Two</p>');
    page.close();
  });

  it('toggles spacing across both the host chapter and infinite-scroll chapters', async () => {
    const initial = '<p>Ch1 A</p><br><p>Ch1 B</p>';
    const appended = '<p>Ch2 A</p><p>&nbsp;</p><p>Ch2 B</p>';
    const page = await loadReader({ initialHtml: sanitize(initial) });
    const { reader, continuousScroll, document } = page.window;

    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 1,
      chapter: makeChapter(2, 0),
      html: sanitize(appended),
    });

    const continued = document.querySelector('.LNReader-chapter-continued')!;
    expect(continued.innerHTML).toBe('<p>Ch2 A</p><p>&nbsp;</p><p>Ch2 B</p>');

    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      removeExtraParagraphSpacing: true,
    };
    await settle(page.window);
    expect(page.chapterElement().innerHTML).toBe('<p>Ch1 A</p><p>Ch1 B</p>');
    expect(continued.innerHTML).toBe('<p>Ch2 A</p><p></p><p>Ch2 B</p>');

    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      removeExtraParagraphSpacing: false,
    };
    await settle(page.window);
    expect(page.chapterElement().innerHTML).toBe(
      '<p>Ch1 A</p><br><p>Ch1 B</p>',
    );
    expect(continued.innerHTML).toBe('<p>Ch2 A</p><p>&nbsp;</p><p>Ch2 B</p>');
    page.close();
  });

  it('preserves leading blank lines in pre blocks without double-parsing', async () => {
    const source = sanitize(
      '<pre>\n\n  indented code\n</pre><p>One</p><br><p>Two</p>',
    );

    const pageOff = await loadReader({ removeExtraParagraphSpacing: false });
    await pageOff.setChapter(2, 0, source);
    expect(pageOff.chapterElement().querySelector('pre')?.textContent).toBe(
      '\n  indented code\n',
    );
    pageOff.close();

    const pageOn = await loadReader({ removeExtraParagraphSpacing: true });
    await pageOn.setChapter(2, 0, source);
    expect(pageOn.chapterElement().querySelector('pre')?.textContent).toBe(
      '\n  indented code\n',
    );
    expect(pageOn.chapterElement().innerHTML).toBe(
      '<pre>\n  indented code\n</pre><p>One</p><p>Two</p>',
    );
    pageOn.close();
  });

  it('leaves raw non-breaking spaces and tags inside style blocks unchanged', async () => {
    const source = sanitize(
      '<style>p::before { content: "\u00a0"; }</style><p>One</p><br><br><p>&nbsp;</p><style class="chapter-css">p::after { content: "\u00a0<br />"; }</style><p>Two</p>',
    );
    const expected =
      '<style>p::before { content: "\u00a0"; }</style><p>One</p><p></p><style class="chapter-css">p::after { content: "\u00a0<br />"; }</style><p>Two</p>';

    const assertStylePreserved = (root: Element) => {
      const styles = root.querySelectorAll('style');
      expect(styles).toHaveLength(2);
      expect(styles[0].textContent).toBe('p::before { content: "\u00a0"; }');
      expect(styles[1].textContent).toBe(
        'p::after { content: "\u00a0<br />"; }',
      );
      expect(root.innerHTML).toBe(expected);
    };

    const initialPage = await loadReader({
      removeExtraParagraphSpacing: true,
      initialHtml: source,
    });
    assertStylePreserved(initialPage.chapterElement());
    initialPage.close();

    const swappedPage = await loadReader({ removeExtraParagraphSpacing: true });
    await swappedPage.setChapter(2, 0, source);
    assertStylePreserved(swappedPage.chapterElement());

    const { continuousScroll, document } = swappedPage.window;
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html: source,
    });
    assertStylePreserved(
      document.querySelector('.LNReader-chapter-continued')!,
    );
    swappedPage.close();
  });

  it('matches literal initial-load output across unchanged and mixed spacing cases', async () => {
    const cases: [string, string][] = [
      ['<p>One<br>Two</p>', '<p>One<br>Two</p>'],
      ['<p>One<br><br>Two</p>', '<p>One<br><br>Two</p>'],
      ['<p>Hello&nbsp;world</p>', '<p>Hello&nbsp;world</p>'],
      ['<p>One</p><br>&nbsp;<br><p>Two</p>', '<p>One</p>&nbsp;<p>Two</p>'],
      ['<p>One</p><br>&nbsp;indented', '<p>One</p>&nbsp;indented'],
      [
        'Line 1<br><br><br><br>&nbsp;&nbsp;Line 2',
        'Line 1<br><br>&nbsp;&nbsp;Line 2',
      ],
      ['Line 1<br><br>Line 2', 'Line 1<br><br>Line 2'],
      [
        '<p class="lead">One</p><br><br><p class="body">Two</p>',
        '<p class="lead">One</p><p class="body">Two</p>',
      ],
      [
        '<p>One</p><p><span><br></span></p><p>Two</p>',
        '<p>One</p><p><span></span></p><p>Two</p>',
      ],
      [
        `<p>${'&nbsp;'.repeat(40)}Centered heading</p>`,
        `<p>${'&nbsp;'.repeat(40)}Centered heading</p>`,
      ],
      [
        '<p>هل هذا صحيح؟</p><br><p>&nbsp;</p><p>यह एक परीक्षण है।</p>',
        '<p>هل هذا صحيح؟</p><p></p><p>यह एक परीक्षण है।</p>',
      ],
    ];

    for (const [raw, expected] of cases) {
      const sanitized = sanitize(raw);
      const initialPage = await loadReader({
        removeExtraParagraphSpacing: true,
        initialHtml: sanitized,
      });
      const swappedPage = await loadReader({
        removeExtraParagraphSpacing: true,
      });
      await swappedPage.setChapter(2, 0, sanitized);

      expect(initialPage.chapterElement().innerHTML).toBe(expected);
      expect(swappedPage.chapterElement().innerHTML).toBe(expected);

      initialPage.close();
      swappedPage.close();
    }
  });

  it('works alongside bionic reading on swapped chapters', async () => {
    const page = await loadReader({
      bionicReading: true,
      removeExtraParagraphSpacing: true,
    });

    await page.setChapter(
      2,
      0,
      sanitize('<p>One</p><br><p>&nbsp;</p><p>Two</p>'),
    );

    expect(page.chapterElement().innerHTML).toBe(
      '<p><b>On</b>e</p><p></p><p><b>Tw</b>o</p>',
    );
    page.close();
  });

  it('keeps Custom JS markup and CSS selectors consistent across initial load, Next, and Infinite Scroll', async () => {
    const chapterSource = sanitize(
      '<p>First paragraph</p><br><br><p>&nbsp;</p><p>Second paragraph</p>',
    );
    const page = await loadReader({
      removeExtraParagraphSpacing: true,
      initialHtml: chapterSource,
      customJS:
        'html = `<header class="custom-banner">${chapterName}</header>${html}`;',
    });
    const { continuousScroll, document } = page.window;

    const assertNormalizedDom = (root: Element, expectedName: string) => {
      expect(root.querySelector('.custom-banner')?.textContent).toBe(
        expectedName,
      );
      expect(root.querySelectorAll('br')).toHaveLength(0);
      expect(root.querySelectorAll('p + p')).toHaveLength(2);
      expect(root.querySelectorAll('p:empty')).toHaveLength(1);
    };

    assertNormalizedDom(page.chapterElement(), 'Chapter 1');

    await page.setChapter(2, 0, chapterSource);
    assertNormalizedDom(page.chapterElement(), 'Chapter 2');

    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html: chapterSource,
    });
    assertNormalizedDom(
      document.querySelector('.LNReader-chapter-continued')!,
      'Chapter 3',
    );
    page.close();
  });
});
