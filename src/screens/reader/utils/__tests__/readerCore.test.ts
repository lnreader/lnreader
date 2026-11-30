import {
  CHAPTER_HEIGHT,
  loadReader,
  makeChapter,
  settle,
  VIEWPORT,
  type ReaderWindow,
} from './readerTestHarness';
import { buildTtsQueueFromHtml } from '../ttsQueue';

const restoredTop = (progress: number) =>
  (CHAPTER_HEIGHT * progress) / 100 - VIEWPORT.height;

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
    const { continuousScroll, document } = page.window as ReaderWindow & {
      continuousScroll: any;
    };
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

  it("re-runs the user's custom JS on the new chapter", async () => {
    const page = await loadReader({
      customJS: `window.lnApplyCustomJS = () => {
        const el = document.querySelector('#LNReader-chapter');
        el.innerHTML = el.innerHTML.replace('chapter', 'CHAPTER');
      };`,
    });

    await page.setChapter(2, 0, '<p>Second chapter</p>');

    expect(page.chapterElement().innerHTML).toBe('<p>Second CHAPTER</p>');
    expect(page.window.reader.rawHTML).toBe('<p>Second chapter</p>');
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

describe('TTS highlight with a queue the app built', () => {
  // As the TTS auto-advance builds it: from the raw chapter HTML, before the
  // user's custom JS removed a credits line and uncensored two paragraphs.
  const rawHtml = [
    '<p>Translator: Someone</p>',
    '<p>The morning was quiet.</p>',
    '<p>Sh*t, he said, the whole town had heard about it already.</p>',
    '<p>F*ck!</p>',
    '<p>Then the bells rang.</p>',
  ].join('');

  const loadAdvancedChapter = async () => {
    const page = await loadReader();
    // jsdom has no layout, so it has no innerText either.
    Object.defineProperty(
      (page.window as any).HTMLElement.prototype,
      'innerText',
      {
        get() {
          return this.textContent;
        },
        configurable: true,
      },
    );
    await page.setChapter(2, 0, rawHtml);
    const paragraphs = Array.from(
      page.chapterElement().querySelectorAll('p'),
    ) as HTMLElement[];
    paragraphs[0].textContent = '';
    paragraphs[2].textContent =
      'Shit, he said, the whole town had heard about it already.';
    paragraphs[3].textContent = 'Fuck!';
    page.window.tts.setPlaybackState('playing');
    page.window.tts.setAudioQueue(buildTtsQueueFromHtml(rawHtml));
    return { page, paragraphs };
  };

  const highlighted = (page: Awaited<ReturnType<typeof loadReader>>) =>
    Array.from(page.chapterElement().querySelectorAll('.highlight')).map(
      element => element.textContent,
    );

  it('highlights the paragraph being read, not the one at the same position', async () => {
    const { page, paragraphs } = await loadAdvancedChapter();

    page.window.tts.setActiveIndex(1);
    expect(highlighted(page)).toEqual([paragraphs[1].textContent]);
    page.window.tts.setActiveIndex(2);
    expect(highlighted(page)).toEqual([paragraphs[2].textContent]);
    page.window.tts.setActiveIndex(3);
    expect(highlighted(page)).toEqual(['Fuck!']);
    page.window.tts.setActiveIndex(4);
    expect(highlighted(page)).toEqual(['Then the bells rang.']);
    expect(
      page.window.document.getElementById('TTS-Progress')?.textContent,
    ).toBe('5/5');
    page.close();
  });

  it('keeps the last highlight while reading a line the page removed', async () => {
    const { page, paragraphs } = await loadAdvancedChapter();

    page.window.tts.setActiveIndex(1);
    page.window.tts.setActiveIndex(0);

    expect(highlighted(page)).toEqual([paragraphs[1].textContent]);
    expect(
      page.window.document.getElementById('TTS-Progress')?.textContent,
    ).toBe('1/5');
    page.close();
  });

  it('goes back to matching by position once the page starts its own queue', async () => {
    const { page } = await loadAdvancedChapter();

    page.window.tts.start();
    page.window.tts.setActiveIndex(0);

    expect(highlighted(page)).toEqual(['The morning was quiet.']);
    page.close();
  });
});
