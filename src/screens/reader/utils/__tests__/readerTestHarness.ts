import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

/**
 * Loads the real reader page scripts into jsdom. jsdom has no layout engine,
 * so the few measurements the reader takes are stubbed with fixed sizes.
 */

export type Posted = { type: string; data?: unknown; chapterId?: number };

export type ReaderWindow = Window & {
  reader: any;
  tts: any;
  pageReader: any;
  readerSearch: any;
  lnApplyCustomJS?: () => void;
};

export const SCRIPTS = [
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

export const VIEWPORT = { width: 400, height: 800 };
export const CHAPTER_HEIGHT = 10000;
export const TTS_CONTROLLER_SIZE = 48;

export const makeChapter = (id: number, progress: number) => ({
  id,
  novelId: 1,
  name: `Chapter ${id}`,
  progress,
  path: `/chapter-${id}`,
});

export const strings = {
  finished: 'Finished',
  noNextChapter: 'No next chapter',
  removeText: 'Remove',
  replaceText: 'Replace',
};

export const settle = (window: ReaderWindow, ms = 40) =>
  new Promise<void>(resolve => window.setTimeout(resolve, ms));

/** Changes the viewport size and fires `resize`, as a rotation would. */
export const resizeViewport = (
  window: ReaderWindow,
  width: number,
  height: number,
) => {
  const win = window as any;
  win.innerWidth = width;
  win.innerHeight = height;
  window.dispatchEvent(new win.Event('resize'));
};

const DEFAULT_READER_SETTINGS = { theme: '#000', fontFamily: '', tts: {} };

export const loadReader = async ({
  pageReader = false,
  customJS = '',
  bionicReading = false,
  readerSettings,
  replaceReaderSettings = false,
  configExtras = {},
}: {
  pageReader?: boolean;
  customJS?: string;
  bionicReading?: boolean;
  /** Shallow-merged over the default reader settings. */
  readerSettings?: Record<string, unknown>;
  /** Uses `readerSettings` as-is instead of merging, e.g. to omit `tts`. */
  replaceReaderSettings?: boolean;
  /** Merged into `initialReaderConfig`. */
  configExtras?: Record<string, unknown>;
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
      <div id="LNReader-chapter"><p>First chapter</p></div>
      <div id="reader-ui"></div>
      <script>
        var initialPageReaderConfig = { nextChapterScreenVisible: false };
        var initialReaderConfig = ${JSON.stringify({
          readerSettings: replaceReaderSettings
            ? readerSettings
            : { ...DEFAULT_READER_SETTINGS, ...readerSettings },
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
          ...configExtras,
        })};
      </script>
      ${SCRIPTS.map(code => `<script>${code}</script>`).join('\n')}
      ${customJS ? `<script>${customJS}</script>` : ''}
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
        Object.defineProperty(win, 'innerWidth', {
          value: VIEWPORT.width,
          writable: true,
          configurable: true,
        });
        Object.defineProperty(win, 'innerHeight', {
          value: VIEWPORT.height,
          writable: true,
          configurable: true,
        });
        Object.defineProperty(win, 'scrollY', { value: 0, writable: true });
        win.scrollTo = ({ top }: { top: number }) => {
          scrollCalls.push(top);
          win.scrollY = Math.max(0, top);
        };
        win.scrollBy = () => {};
        win.Element.prototype.scrollIntoView = () => {};
        // jsdom has no elementsFromPoint; an empty result means no paragraph
        // is under a dragged controller, so a drag never starts reading.
        win.document.elementsFromPoint = () => [];
        const isChapter = (el: Element) => el.id === 'LNReader-chapter';
        const isController = (el: Element) => el.id === 'TTS-Controller';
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
        for (const prop of ['offsetWidth', 'offsetHeight']) {
          Object.defineProperty(win.HTMLElement.prototype, prop, {
            get() {
              return isController(this) ? TTS_CONTROLLER_SIZE : 0;
            },
          });
        }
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
