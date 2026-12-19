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
  swipeNext: 'Swipe up',
  swipePrevious: 'Swipe down',
  releaseChapter: 'Release to open',
  noNextChapter: 'No next chapter',
  removeText: 'Remove',
  replaceText: 'Replace',
};

const settle = (window: ReaderWindow, ms = 40) =>
  new Promise<void>(resolve => window.setTimeout(resolve, ms));

const loadReader = async ({
  pageReader = false,
  initialHTML = '<p>First chapter</p>',
  translationLanguage = '',
  customJS = '',
  bionicReading = false,
}: {
  pageReader?: boolean;
  initialHTML?: string;
  translationLanguage?: string;
  customJS?: string;
  bionicReading?: boolean;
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
      <style id="ln-translation-css"></style>
    </head><body>
      <div class="transition-chapter">${chapter.name}</div>
      <div id="LNReader-chapter">${initialHTML}</div>
      <div id="reader-ui"></div>
      <script>
        var initialPageReaderConfig = { nextChapterScreenVisible: false };
        var initialReaderConfig = ${JSON.stringify({
          readerSettings: { theme: '#000', fontFamily: '', tts: {} },
          translationLanguage,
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

const touchEdge = (
  el: HTMLElement,
  type: string,
  y: number,
  x = 180,
  count = 1,
) => {
  const event = el.ownerDocument.createEvent('Event');
  event.initEvent('touch' + type, true, true);
  const touch = { screenX: x, screenY: y };
  Object.assign(event, {
    touches:
      type === 'end' || type === 'cancel' ? [] : Array(count).fill(touch),
    changedTouches: [touch],
  });
  el.dispatchEvent(event);
};

it.each(['next', 'prev'])(
  'previews %s only from the edge and waits for release',
  async direction => {
    const page = await loadReader({
      translationLanguage: 'ar',
      initialHTML: '<p class="translated-text">مرحبا</p>',
    });
    const { reader, document } = page.window;
    const next = direction === 'next';
    const sign = next ? -1 : 1;
    const send = (type: string, distance: number, x?: number, count?: number) =>
      touchEdge(page.chapterElement(), type, 400 + sign * distance, x, count);
    const preview = () => document.querySelector('.chapter-swipe-preview');
    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      swipeChapterAtEdge: true,
    };
    reader.setAdjacentChapters({
      chapterId: 1,
      nextChapter: makeChapter(2, 0),
      prevChapter: makeChapter(0, 100),
    });
    await settle(page.window);
    expect(document.querySelector('.next-button')).toBeNull();
    send('start', 0);
    page.window.scrollTo({ top: next ? restoredTop(100) : 0 });
    send('move', 140);
    send('end', 140);
    expect(preview()).toBeNull();
    send('start', 0);
    send('move', 40);
    expect(preview()?.textContent).toContain(next ? 'Chapter 2' : 'Chapter 0');
    send('end', 40);
    expect(preview()).toBeNull();
    send('start', 0);
    send('move', 128);
    send('end', 20);
    send('start', 0);
    send('move', 135, 320);
    send('end', 135, 320);
    send('start', 0);
    send('move', 130, 180, 2);
    send('end', 130);
    send('start', 0);
    send('move', 130);
    send('cancel', 130);
    send('start', 0);
    send('move', 130);
    expect(preview()?.textContent).toContain('Release to open');
    const turns = () =>
      page.posted.filter(p => ['next', 'prev', 'refresh'].includes(p.type));
    expect(turns()).toEqual([]);
    send('end', 130);
    send('start', 0);
    send('move', 130);
    send('end', 130);
    expect(turns()).toEqual([
      { type: direction, chapterId: 1, targetId: next ? 2 : 0 },
    ]);
    expect(preview()).toBeNull();
    page.close();
  },
);

it('cancels a swipe when neighbours change and restores pull-to-refresh in button mode', async () => {
  const page = await loadReader();
  const { reader, document } = page.window;
  const send = (type: string, y: number) =>
    touchEdge(page.chapterElement(), type, y);
  reader.generalSettings.val = {
    ...reader.generalSettings.val,
    swipeChapterAtEdge: true,
  };
  await settle(page.window);
  page.window.scrollTo({ top: 0 });
  send('start', 100);
  send('move', 245);
  expect(document.querySelector('.chapter-swipe-preview')).toBeNull();
  send('end', 245);
  reader.setAdjacentChapters({ prevChapter: makeChapter(5, 30) });
  send('start', 100);
  send('move', 245);
  reader.setAdjacentChapters({ prevChapter: makeChapter(4, 0) });
  send('end', 245);
  expect(page.posted.some(e => e.type === 'prev' || e.type === 'refresh')).toBe(
    false,
  );
  reader.generalSettings.val = {
    ...reader.generalSettings.val,
    swipeChapterAtEdge: false,
  };
  await settle(page.window);
  send('start', 100);
  send('move', 245);
  send('end', 245);
  expect(page.posted).toContainEqual({ type: 'refresh' });
  page.close();
});

it('separates both sides in search and speech, including mode changes and inline pairs', async () => {
  const page = await loadReader({
    initialHTML:
      '<p><span class="original-text">Hello <em>world</em></span><span class="translated-text">مرحبا</span></p>',
    translationLanguage: 'ar',
  });
  const { reader, readerSearch, tts } = page.window;
  const segments = () =>
    readerSearch
      .buildTextSegments()
      .map((segment: { text: string }) => segment.text);
  const speech = () => {
    tts.initializeQueueFromChapter();
    return tts.textQueue;
  };
  expect(speech()).toEqual(['Hello world', 'مرحبا']);
  expect(segments()).toHaveLength(2);
  reader.setTranslationStyle('', 'ar', 'original', 'translation');
  expect(speech()).toEqual(['مرحبا']);
  expect(segments()).toHaveLength(1);
  readerSearch.search('Hello');
  await settle(page.window);
  expect(readerSearch.total).toBe(1);
  reader.setTranslationStyle('.original-text {display:none!important}', 'ar');
  await settle(page.window);
  expect(readerSearch.total).toBe(0);
  expect(speech()).toEqual(['مرحبا']);
  readerSearch.search('مرحبا');
  await settle(page.window);
  expect(readerSearch.total).toBe(1);
  page.close();
});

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
  it('keeps exactly one clickable Next button through early, late and stale updates, then removes it at the end', async () => {
    const page = await loadReader();
    const { reader, document } = page.window;
    expect(page.posted).toContainEqual({ type: 'reader-ready', chapterId: 1 });
    const publish = (id: number) =>
      reader.setAdjacentChapters({
        chapterId: id,
        nextChapter: makeChapter(id + 1, 0),
        strings: { nextChapter: 'Next ' + (id + 1) },
      });
    publish(1);
    await settle(page.window);
    expect(document.querySelector('.next-button')?.textContent).toBe('Next 2');
    const swap = page.setChapter(2, 0, '<p>Second</p>');
    publish(2);
    await swap;
    reader.setAdjacentChapters({ chapterId: 1 });
    await settle(page.window);
    expect(document.querySelectorAll('.next-button')).toHaveLength(1);
    const next = document.querySelector<HTMLButtonElement>('.next-button')!;
    expect(next.textContent).toBe('Next 3');
    next.click();
    expect(page.posted.filter(event => event.type === 'next')).toHaveLength(1);
    await page.setChapter(3, 0, '<p>Third</p>');
    publish(2);
    await settle(page.window);
    expect(document.querySelector('.next-button')).toBeNull();
    publish(3);
    await settle(page.window);
    expect(document.querySelector('.next-button')?.textContent).toBe('Next 4');
    await page.setChapter(4, 0, '<p>Last</p>');
    expect(document.querySelector('.next-button')).toBeNull();
    expect(document.getElementById('reader-ui')?.textContent).toContain(
      'No next chapter',
    );
    page.close();
  });

  it('updates just the visible preview and keeps adjacent and appended chapters', async () => {
    const page = await loadReader({
      initialHTML: '<p>One</p>',
      translationLanguage: 'ar',
    });
    const { reader, continuousScroll, document } = page.window;
    // jsdom otherwise reports a zero-height document and activates chapter 2.
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: CHAPTER_HEIGHT * 2,
    });
    const next = makeChapter(2, 0);
    reader.setAdjacentChapters({ chapterId: 1, nextChapter: next });
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 1,
      chapter: next,
      html: '<p>Two</p>',
    });
    const html =
      '<p class="original-text">One</p><p class="translated-text">واحد</p>';
    reader.replaceTranslation(1, html);
    expect(
      page
        .chapterElement()
        .querySelector('.translated-text')
        ?.getAttribute('dir'),
    ).toBe('rtl');
    expect(reader.nextChapter.id).toBe(2);
    expect(reader.segments).toHaveLength(2);
    expect(
      document.querySelector('.LNReader-chapter-continued')?.textContent,
    ).toBe('Two');
    await page.setChapter(3, 0, '<p>Three</p>');
    reader.replaceTranslation(1, html);
    expect(page.chapterElement().textContent).toBe('Three');
    page.close();
  });

  it('keeps the original speech queue alive until it stops', async () => {
    const page = await loadReader({ initialHTML: '<p>First paragraph</p>' });
    const { reader, tts } = page.window;
    tts.initializeQueueFromChapter();
    reader.replaceTranslation(1, '<p>Translated</p>');
    expect(page.chapterElement().textContent).toBe('First paragraph');
    tts.reset();
    await settle(page.window);
    expect(page.chapterElement().textContent).toBe('Translated');
    page.close();
  });

  it('isolates cached Arabic translations on open, swap, infinite scroll and text re-render', async () => {
    const html =
      '<p class="original-text" dir="ltr">Alex arrived.</p><p class="translated-text" dir="auto">Alex وصل 123!</p>';
    const page = await loadReader({
      initialHTML: html,
      translationLanguage: 'ar',
      customJS: "html = html.replace('arrived', 'returned');",
    });
    const { reader, continuousScroll, document } = page.window;
    const expectArabic = (host: Element) => {
      expect(host.querySelector('.translated-text')?.getAttribute('dir')).toBe(
        'rtl',
      );
      expect(host.querySelector('.translated-text')?.getAttribute('lang')).toBe(
        'ar',
      );
      expect(host.querySelector('.original-text')?.getAttribute('dir')).toBe(
        'ltr',
      );
    };
    expectArabic(page.chapterElement());
    expect(page.chapterElement().textContent).toContain('returned');
    await page.setChapter(2, 0, html);
    expectArabic(page.chapterElement());
    continuousScroll.status.val = 'loading';
    continuousScroll.append({
      afterChapterId: 2,
      chapter: makeChapter(3, 0),
      html,
    });
    const appended = document.querySelector('.LNReader-chapter-continued')!;
    expectArabic(appended);
    expect(appended.textContent).toContain('returned');
    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      bionicReading: true,
    };
    await settle(page.window);
    expectArabic(page.chapterElement());
    expectArabic(appended);
    reader.setTranslationStyle('.translated-text {color: red}', 'en');
    expect(
      document.querySelectorAll('.translated-text[dir="ltr"][lang="en"]'),
    ).toHaveLength(2);
    expect(document.documentElement.dir).toBe('');
    page.close();
  });

  it('applies reader typography to a cached translation without reloading or changing the original', async () => {
    const page = await loadReader({
      initialHTML:
        '<p class="original-text">First</p><p class="translated-text">الأول</p>',
      translationLanguage: 'ar-DZ',
    });
    const { reader, document } = page.window;
    const translated = document.querySelector('.translated-text');
    const css = document.documentElement.style;
    Object.defineProperty(page.chapterElement(), 'scrollHeight', {
      value: CHAPTER_HEIGHT * 2,
    });
    for (const [alignment, expected] of [
      ['left', 'right'],
      ['justify', 'justify'],
      ['center', 'center'],
    ]) {
      reader.readerSettings.val = {
        ...reader.readerSettings.val,
        textSize: 26,
        lineHeight: 2,
        fontFamily: 'Serif',
        padding: 24,
        textColor: '#abc123',
        textAlign: alignment,
      };
      await settle(page.window);
      expect(css.getPropertyValue('--readerSettings-rtlTextAlign')).toBe(
        expected,
      );
      expect(css.getPropertyValue('--readerSettings-textAlign')).toBe(
        alignment,
      );
    }
    expect(css.getPropertyValue('--readerSettings-fontFamily')).toBe('Serif');
    expect(reader.chapterHeight).toBe(CHAPTER_HEIGHT * 2);
    expect(css.getPropertyValue('--readerSettings-lineHeight')).toBe('2');
    expect(css.getPropertyValue('--readerSettings-textSize')).toBe('26px');
    expect(css.getPropertyValue('--readerSettings-padding')).toBe('24px');
    expect(css.getPropertyValue('--readerSettings-textColor')).toBe('#abc123');
    reader.setTranslationStyle(
      '.original-text { display: none !important; }',
      'ar-DZ',
    );
    expect(document.querySelector('.translated-text')).toBe(translated);
    expect(translated?.getAttribute('dir')).toBe('rtl');
    expect(
      page.window.getComputedStyle(document.querySelector('.original-text')!)
        .display,
    ).toBe('none');
    page.close();
  });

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

  it('stays on the first page when a translation expands the preview during a mode change', async () => {
    const page = await loadReader();
    await page.setChapter(2, 0, '<p>Preview</p>');
    const { reader, pageReader } = page.window;
    Object.defineProperty(page.chapterElement(), 'scrollWidth', {
      value: VIEWPORT.width * 30,
    });
    reader.generalSettings.val = {
      ...reader.generalSettings.val,
      pageReader: true,
    };
    reader.replaceTranslation(2, '<p class="translated-text">نص</p>');
    await settle(page.window);
    expect(pageReader.totalPages.val).toBe(30);
    expect(pageReader.page.val).toBe(0);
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
