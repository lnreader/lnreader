import {
  loadReader,
  resizeViewport,
  settle,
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
