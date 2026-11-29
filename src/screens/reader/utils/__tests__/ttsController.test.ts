import {
  loadReader,
  resizeViewport,
  settle,
  type Posted,
  type ReaderWindow,
} from './readerTestHarness';

/**
 * The floating TTS controller in the reader page. Viewport 400×800 and a
 * 48×48 controller with an 8 px margin, so the largest allowed position is
 * left 344, top 744.
 */

const touch = (
  window: ReaderWindow,
  target: Element,
  type: string,
  clientX: number,
  clientY: number,
) => {
  const event = new (window as any).Event(type, {
    bubbles: true,
    cancelable: true,
  });
  // jsdom has no Touch constructor; the handlers only read these fields.
  Object.defineProperty(event, 'changedTouches', {
    value: [{ clientX, clientY }],
  });
  target.dispatchEvent(event);
};

const moves = (posted: Posted[]) =>
  posted.filter(p => p.type === 'tts-controller-moved').map(p => p.data);

const controller = (window: ReaderWindow) =>
  window.document.getElementById('TTS-Controller') as HTMLElement;

/**
 * Drags the collapsed bubble so its top-left corner lands at (left, top).
 * The bubble starts at the CSS default, which jsdom reports as (0, 0).
 */
const dragBubbleTo = async (
  window: ReaderWindow,
  left: number,
  top: number,
) => {
  const bubble = window.document.querySelector('.tts-collapse-toggle')!;
  touch(window, bubble, 'touchstart', 0, 0);
  touch(window, bubble, 'touchmove', left, top);
  touch(window, bubble, 'touchend', left, top);
  await settle(window);
};

describe('TTS controller position', () => {
  // VanJS only rewrites the style binding when its string changes, so the old
  // binding erased the dragged position when TTS was switched off and on.
  it('keeps the dragged position when TTS is switched off and on', async () => {
    const page = await loadReader();
    const { window } = page;
    await dragBubbleTo(window, 100, 200);

    const settings = window.reader.generalSettings.val;
    window.reader.generalSettings.val = { ...settings, TTSEnable: false };
    await settle(window);
    window.reader.generalSettings.val = { ...settings, TTSEnable: true };
    await settle(window);

    expect(controller(window).style.left).toBe('100px');
    expect(controller(window).style.top).toBe('200px');
    page.close();
  });

  it('keeps the dragged position when another general setting changes', async () => {
    const page = await loadReader();
    const { window } = page;
    await dragBubbleTo(window, 100, 200);

    window.reader.generalSettings.val = {
      ...window.reader.generalSettings.val,
      TTSEnable: true,
      showBatteryAndTime: true,
    };
    await settle(window);

    expect(controller(window).style.left).toBe('100px');
    expect(controller(window).style.top).toBe('200px');
    page.close();
  });

  it('shows the dragging state only while the bubble is held', async () => {
    const page = await loadReader();
    const { window } = page;
    const bubble = window.document.querySelector('.tts-collapse-toggle')!;

    touch(window, bubble, 'touchstart', 0, 0);
    touch(window, bubble, 'touchmove', 50, 50);
    await settle(window);
    expect(controller(window).classList).toContain('active');

    touch(window, bubble, 'touchend', 50, 50);
    await settle(window);
    expect(controller(window).classList).not.toContain('active');
    page.close();
  });

  it('keeps a dragged controller on screen when the viewport shrinks', async () => {
    const page = await loadReader();
    const { window } = page;
    await dragBubbleTo(window, 300, 700);

    resizeViewport(window, 800, 400);
    await settle(window);

    // 800 - 48 - 8 = 744 wide is fine; 400 - 48 - 8 = 344 caps the top.
    expect(controller(window).style.left).toBe('300px');
    expect(controller(window).style.top).toBe('344px');
    page.close();
  });

  it('posts the new position when a drag ends', async () => {
    const page = await loadReader();
    const { window } = page;
    await dragBubbleTo(window, 100, 200);

    const handle = window.document.querySelector('.tts-drag-handle')!;
    touch(window, handle, 'touchstart', 100, 200);
    touch(window, handle, 'touchmove', 120, 260);
    touch(window, handle, 'touchend', 120, 260);
    await settle(window);

    expect(moves(page.posted)).toEqual([
      { left: 100, top: 200, orientation: 'portrait' },
      { left: 120, top: 260, orientation: 'portrait' },
    ]);
    page.close();
  });

  it('does not post for a tap, a cancelled drag or an expand clamp', async () => {
    const page = await loadReader();
    const { window } = page;
    const bubble = window.document.querySelector('.tts-collapse-toggle')!;

    // A tap expands the controller, which clamps it into the viewport.
    touch(window, bubble, 'touchstart', 0, 0);
    touch(window, bubble, 'touchend', 0, 0);
    await settle(window);

    const handle = window.document.querySelector('.tts-drag-handle')!;
    touch(window, handle, 'touchstart', 8, 8);
    touch(window, handle, 'touchmove', 60, 60);
    touch(window, handle, 'touchcancel', 60, 60);
    await settle(window);

    expect(moves(page.posted)).toEqual([]);
    page.close();
  });

  it('restores a saved position for the current orientation', async () => {
    const page = await loadReader({
      configExtras: {
        controllerPositions: { portrait: { left: 100, top: 200 } },
      },
    });
    const { window } = page;

    expect(controller(window).style.left).toBe('100px');
    expect(controller(window).style.top).toBe('200px');
    expect(controller(window).classList).not.toContain('tts-positioning');
    page.close();
  });

  it('clamps a restored position into the viewport', async () => {
    const page = await loadReader({
      configExtras: {
        controllerPositions: { portrait: { left: 390, top: 790 } },
      },
    });
    const { window } = page;

    expect(controller(window).style.left).toBe('344px');
    expect(controller(window).style.top).toBe('744px');
    page.close();
  });

  it('uses the default position when only the other orientation is saved', async () => {
    const page = await loadReader({
      configExtras: {
        controllerPositions: { landscape: { left: 100, top: 50 } },
      },
    });
    const { window } = page;

    expect(controller(window).style.left).toBe('');
    expect(controller(window).style.top).toBe('');
    page.close();
  });

  describe('with remember position on', () => {
    const remember = { tts: { rememberControllerPosition: true } };

    it('moves to the seeded position for the new orientation', async () => {
      const page = await loadReader({
        readerSettings: remember,
        configExtras: {
          controllerPositions: {
            portrait: { left: 100, top: 200 },
            landscape: { left: 500, top: 100 },
          },
        },
      });
      const { window } = page;

      resizeViewport(window, 800, 400);
      await settle(window);

      expect(controller(window).style.left).toBe('500px');
      expect(controller(window).style.top).toBe('100px');
      page.close();
    });

    it('goes back to the default position when the new orientation has none', async () => {
      const page = await loadReader({
        readerSettings: remember,
        configExtras: {
          controllerPositions: { portrait: { left: 100, top: 200 } },
        },
      });
      const { window } = page;

      resizeViewport(window, 800, 400);
      await settle(window);

      expect(controller(window).style.left).toBe('');
      expect(controller(window).style.top).toBe('');
      page.close();
    });

    it('clamps on a resize that keeps the orientation', async () => {
      const page = await loadReader({
        readerSettings: remember,
        configExtras: {
          controllerPositions: { portrait: { left: 100, top: 744 } },
        },
      });
      const { window } = page;

      resizeViewport(window, 400, 600);
      await settle(window);

      expect(controller(window).style.top).toBe('544px');
      page.close();
    });
  });

  it('tracks the orientation while remember position is off', async () => {
    const page = await loadReader();
    const { window } = page;

    resizeViewport(window, 800, 400);
    await settle(window);
    window.reader.readerSettings.val = {
      ...window.reader.readerSettings.val,
      tts: { rememberControllerPosition: true },
    };
    window.reader.setControllerPositions({ portrait: { left: 100, top: 200 } });
    resizeViewport(window, 400, 800);
    await settle(window);

    expect(controller(window).style.left).toBe('100px');
    expect(controller(window).style.top).toBe('200px');
    page.close();
  });

  it('loads without saved positions in the config', async () => {
    const page = await loadReader({
      replaceReaderSettings: true,
      readerSettings: {},
    });
    const { window } = page;
    await dragBubbleTo(window, 100, 200);

    expect(moves(page.posted)).toHaveLength(1);
    page.close();
  });

  it('leaves a controller at its default position alone on resize', async () => {
    const page = await loadReader();
    const { window } = page;

    resizeViewport(window, 800, 400);
    await settle(window);

    expect(controller(window).style.left).toBe('');
    expect(controller(window).style.top).toBe('');
    page.close();
  });
});

describe('TTS controller auto-fade', () => {
  const fade = { tts: { controllerAutoFade: true, controllerFadeDelaySec: 1 } };

  const play = async (window: ReaderWindow, state: string) => {
    window.tts.setPlaybackState(state);
    await settle(window);
  };

  const isFaded = (window: ReaderWindow) =>
    controller(window).classList.contains('faded');

  const fadedOpacity = (window: ReaderWindow) =>
    controller(window)
      .getAttribute('style')
      ?.match(/--tts-controller-faded-opacity:\s*([^;]+)/)?.[1]
      ?.trim();

  const tapToggle = async (window: ReaderWindow) => {
    (
      window.document.querySelector('.tts-collapse-toggle') as HTMLElement
    ).click();
    await settle(window);
  };

  it('fades after the delay while playing', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;

    await play(window, 'playing');
    expect(isFaded(window)).toBe(false);
    await settle(window, 1100);

    expect(isFaded(window)).toBe(true);
    expect(controller(window).classList).toContain('auto-fade');
    page.close();
  });

  it('unfades when expanded and fades again after collapsing', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;
    await play(window, 'playing');
    await settle(window, 1100);

    await tapToggle(window);
    expect(isFaded(window)).toBe(false);

    await tapToggle(window);
    await settle(window, 500);
    expect(isFaded(window)).toBe(false);
    await settle(window, 700);
    expect(isFaded(window)).toBe(true);
    page.close();
  });

  it.each(['paused', 'idle', 'completed', 'error'])(
    'unfades when playback becomes %s',
    async state => {
      const page = await loadReader({ readerSettings: fade });
      const { window } = page;
      await play(window, 'playing');
      await settle(window, 1100);

      await play(window, state);

      expect(isFaded(window)).toBe(false);
      page.close();
    },
  );

  it('stays faded through loading after playing, and a chapter swap', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;
    await play(window, 'playing');
    await settle(window, 1100);

    await play(window, 'loading');
    await page.setChapter(2, 0, '<p>Second chapter</p>');

    expect(isFaded(window)).toBe(true);
    page.close();
  });

  it('does not count a loading that comes before any playback', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;

    await play(window, 'loading');
    await settle(window, 1100);

    expect(isFaded(window)).toBe(false);
    page.close();
  });

  it('starts faded on a page rebuilt during auto-advance', async () => {
    const page = await loadReader({
      readerSettings: fade,
      configExtras: { controllerStartFaded: true },
    });
    const { window } = page;
    expect(isFaded(window)).toBe(true);

    await play(window, 'playing');

    expect(isFaded(window)).toBe(true);
    page.close();
  });

  it('does not start faded when fade was turned off', async () => {
    const page = await loadReader({
      configExtras: { controllerStartFaded: true },
    });

    expect(isFaded(page.window)).toBe(false);
    page.close();
  });

  it('unfades on a touch on the controller', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;
    await play(window, 'playing');
    await settle(window, 1100);

    touch(window, controller(window), 'touchstart', 10, 10);
    await settle(window);

    expect(isFaded(window)).toBe(false);
    page.close();
  });

  it('unfades on a click on the collapsed controller itself', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;
    await play(window, 'playing');
    await settle(window, 1100);

    controller(window).click();
    await settle(window);

    expect(isFaded(window)).toBe(false);
    expect(controller(window).classList).toContain('collapsed');
    page.close();
  });

  it('unfades and expands on a click on the toggle (TalkBack)', async () => {
    const page = await loadReader({ readerSettings: fade });
    const { window } = page;
    await play(window, 'playing');
    await settle(window, 1100);

    await tapToggle(window);

    expect(isFaded(window)).toBe(false);
    expect(controller(window).classList).not.toContain('collapsed');
    page.close();
  });

  it('never fades with auto-fade off', async () => {
    const page = await loadReader();
    const { window } = page;

    await play(window, 'playing');
    await settle(window, 1100);

    expect(isFaded(window)).toBe(false);
    expect(controller(window).classList).not.toContain('auto-fade');
    page.close();
  });

  describe('settings robustness', () => {
    it('uses defaults with empty or missing tts settings', async () => {
      const empty = await loadReader();
      expect(fadedOpacity(empty.window)).toBe('0.3');
      empty.close();

      const missing = await loadReader({
        replaceReaderSettings: true,
        readerSettings: { theme: '#000', fontFamily: '' },
      });
      expect(fadedOpacity(missing.window)).toBe('0.3');
      missing.close();
    });

    it('clamps the opacity into 20-70%', async () => {
      const low = await loadReader({
        readerSettings: { tts: { controllerFadeOpacity: 0 } },
      });
      expect(fadedOpacity(low.window)).toBe('0.2');
      low.close();

      const high = await loadReader({
        readerSettings: { tts: { controllerFadeOpacity: 0.9 } },
      });
      expect(fadedOpacity(high.window)).toBe('0.7');
      high.close();
    });

    it('falls back to 30% for an opacity that is not a number', async () => {
      const page = await loadReader();
      const { window } = page;

      for (const value of [Number.NaN, 'abc']) {
        window.reader.readerSettings.val = {
          ...window.reader.readerSettings.val,
          tts: { controllerFadeOpacity: value },
        };
        await settle(window);
        expect(fadedOpacity(window)).toBe('0.3');
      }
      page.close();
    });

    it('clamps a zero delay to one second', async () => {
      const page = await loadReader({
        readerSettings: {
          tts: { controllerAutoFade: true, controllerFadeDelaySec: 0 },
        },
      });
      const { window } = page;
      await play(window, 'playing');

      await settle(window, 500);
      expect(isFaded(window)).toBe(false);
      await settle(window, 600);
      expect(isFaded(window)).toBe(true);
      page.close();
    });

    it('falls back to three seconds for a delay that is not a number', async () => {
      const page = await loadReader({
        readerSettings: {
          tts: { controllerAutoFade: true, controllerFadeDelaySec: 'abc' },
        },
      });
      const { window } = page;
      await play(window, 'playing');

      await settle(window, 1100);
      expect(isFaded(window)).toBe(false);
      page.close();
    });
  });
});
