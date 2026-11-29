const { div, p, img, button, span } = van.tags;

const seekbarEnd = () => {
  const { chapterTop, chapterHeight, chapterElement, segments } = reader;
  const chapterEnd = chapterTop + chapterHeight;
  // The ending controls follow the last chapter in the document.
  return segments[segments.length - 1].element === chapterElement
    ? Math.max(
        chapterEnd,
        (document.scrollingElement ?? document.documentElement).scrollHeight,
      )
    : chapterEnd;
};

/**
 * Registers a callback for the scrolled-through ratio, coalesced to one call
 * per frame. Every scroll-driven indicator shares this: separate `scroll`
 * listeners all re-run the same work on the same frames, and that shows up
 * directly as scrolling smoothness.
 */
const onScrollRatio = (() => {
  const callbacks = [];
  let queued = false;

  const scheduleUpdate = () => {
    if (queued) {
      return;
    }
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      // Settles which chapter is current first: the ratio is relative to it.
      continuousScroll.update();
      const end = seekbarEnd();
      const viewportBottom = window.scrollY + reader.layoutHeight;
      const ratio = Math.min(
        1,
        (viewportBottom - reader.chapterTop) / (end - reader.chapterTop),
      );
      for (const callback of callbacks) {
        callback(ratio);
      }
    });
  };

  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('reader-position-restored', scheduleUpdate);

  return callback => callbacks.push(callback);
})();

/** Where infinite scrolling stands, shown below the last loaded chapter. */
const ContinuousScrollStatus = () => {
  switch (continuousScroll.status.val) {
    case 'end':
      return div(div({ class: 'info-text' }, reader.strings.noNextChapter));
    case 'error':
      return div(
        div(
          { class: 'info-text' },
          [reader.strings.nextChapterLoadFailed, continuousScroll.errorMessage]
            .filter(Boolean)
            .join(': '),
        ),
        button(
          {
            class: 'next-button',
            onclick: e => {
              e.stopPropagation();
              continuousScroll.retry();
            },
          },
          reader.strings.retry,
        ),
      );
    default:
      return div(
        div({ class: 'info-text' }, reader.strings.loadingNextChapter),
      );
  }
};

const ChapterEnding = () => {
  return () =>
    // Subscribes to chapter swaps, which replace `reader.strings`.
    reader.chapterVersion.val >= 0 && reader.generalSettings.val.pageReader
      ? div()
      : reader.generalSettings.val.infiniteScroll
      ? ContinuousScrollStatus()
      : div(() =>
          div(
            div({ class: 'info-text' }, reader.strings.finished),
            // Reading `adjacentVersion` subscribes this binding to the adjacent
            // chapters (and the chapter's strings) being pushed in after the
            // chapter itself was rendered.
            reader.adjacentVersion.val >= 0 && reader.nextChapter
              ? button(
                  {
                    class: 'next-button',
                    onclick: e => {
                      e.stopPropagation();
                      reader.post({ type: 'next' });
                    },
                  },
                  reader.strings.nextChapter,
                )
              : div({ class: 'info-text' }, reader.strings.noNextChapter),
          ),
        );
};

const Scrollbar = () => {
  const horizontal = van.derive(
    () => !reader.generalSettings.val.verticalSeekbar,
  );
  let lock = false;
  const percentage = van.state(0);
  const update = ratio => {
    if (ratio > 1) {
      ratio = 1;
    }
    if (reader.generalSettings.val.pageReader) {
      pageReader.movePage(
        parseInt(pageReader.totalPages.val * Math.min(0.99, ratio)),
      );
      return;
    }
    percentage.val = parseInt(ratio * 100);
    if (lock) {
      window.scrollTo({
        // Kept inside the current chapter: the top of the screen crossing into
        // the previous one would make that one current.
        top: Math.max(
          reader.chapterTop,
          reader.chapterTop +
            (seekbarEnd() - reader.chapterTop) * ratio -
            reader.layoutHeight,
        ),
        behavior: 'instant',
      });
    }
  };
  onScrollRatio(
    ratio => !lock && !reader.generalSettings.val.pageReader && update(ratio),
  );
  return div(
    { id: 'ScrollBar' },
    div(
      { class: 'scrollbar-item scrollbar-text', id: 'scrollbar-percentage' },
      () =>
        reader.generalSettings.val.pageReader
          ? pageReader.page.val + 1
          : percentage.val,
    ),
    div(
      { class: 'scrollbar-item', id: 'scrollbar-slider' },
      div(
        { id: 'scrollbar-track' },
        div(
          {
            id: 'scrollbar-progress',
            style: () => {
              const percentageValue = reader.generalSettings.val.pageReader
                ? ((pageReader.page.val + 1) / pageReader.totalPages.val) * 100
                : percentage.val;
              return horizontal.val
                ? `width: ${percentageValue}%; height: 100%;`
                : `height: ${percentageValue}%; width: 100%;`;
            },
          },
          div(
            {
              id: 'scrollbar-thumb-wrapper',
              ontouchstart: () => {
                lock = true;
              },
              ontouchend: () => {
                lock = false;
              },
              ontouchmove: function (e) {
                const slider = this.parentElement.parentElement.parentElement;
                const sliderHeight = horizontal.val
                  ? slider.clientWidth
                  : slider.clientHeight;
                const sliderOffsetY = horizontal.val
                  ? slider.getBoundingClientRect().left
                  : slider.getBoundingClientRect().top;
                const ratio =
                  ((horizontal.val
                    ? e.changedTouches[0].clientX
                    : e.changedTouches[0].clientY) -
                    sliderOffsetY) /
                  sliderHeight;
                update(ratio < 0 ? 0 : ratio);
              },
            },
            div({ id: 'scrollbar-thumb' }),
          ),
        ),
      ),
    ),
    div(
      {
        class: 'scrollbar-item scrollbar-text',
        id: 'scrollbar-percentage-max',
      },
      () =>
        reader.generalSettings.val.pageReader ? pageReader.totalPages.val : 100,
    ),
  );
};

const ToolWrapper = () => {
  const horizontal = van.derive(
    () => !reader.generalSettings.val.verticalSeekbar,
  );
  return div(
    {
      id: 'ToolWrapper',
      class: () =>
        `${reader.hidden.val ? 'hidden' : ''} ${
          horizontal.val ? 'horizontal' : ''
        }`,
    },
    Scrollbar(),
  );
};

const ImageModal = ({ src }) => {
  return div(
    {
      id: 'Image-Modal',
      class: () => (src.val ? 'show' : ''),
      onclick: e => {
        if (e.target.id !== 'Image-Modal-img') {
          e.stopPropagation();
          src.val = '';
        }
      },
    },
    img({
      id: 'Image-Modal-img',
      src: src,
      alt: () => (src.val ? `Cant not render image from ${src.val}` : ''),
    }),
  );
};

const ModalWrapper = () => {
  const imgSrc = van.state('');
  const showImage = src => {
    imgSrc.val = src;
    reader.viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=10',
    );
  };
  const hideImage = () => {
    imgSrc.val = '';
    reader.viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=1.0',
    );
  };

  document.addEventListener('contextmenu', e => {
    if (e.target instanceof HTMLImageElement) {
      if (!imgSrc.val) {
        showImage(e.target.src);
      } else {
        hideImage();
      }
    }
  });
  document.addEventListener('ln:chapter-change', () => {
    if (imgSrc.val) {
      hideImage();
    }
  });
  return div(ImageModal({ src: imgSrc }));
};

const Footer = () => {
  const percentage = van.state(0);
  const time = van.state(
    new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  );
  onScrollRatio(ratio => {
    percentage.val = parseInt(ratio * 100);
  });
  setInterval(() => {
    if (!reader.generalSettings.val.showBatteryAndTime) {
      return;
    }
    time.val = new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }, 10000);
  const wrapper = div(
    {
      id: 'reader-footer-wrapper',
      class: () =>
        reader.generalSettings.val.showBatteryAndTime ||
        reader.generalSettings.val.showScrollPercentage
          ? ''
          : 'd-none',
    },
    div(
      { id: 'reader-footer' },

      div(
        {
          id: 'reader-battery',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showBatteryAndTime ? '' : 'hidden'
            }`,
        },
        () => Math.ceil(reader.batteryLevel.val * 100) + '%',
      ),
      div(
        {
          id: 'reader-percentage',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showScrollPercentage ? '' : 'hidden'
            }`,
        },
        () =>
          reader.generalSettings.val.pageReader
            ? `${pageReader.page.val + 1}/${pageReader.totalPages.val}`
            : percentage.val + '%',
      ),
      div(
        {
          id: 'reader-time',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showBatteryAndTime ? '' : 'hidden'
            }`,
        },
        time,
      ),
    ),
  );
  const footerObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      '--pageReader-footerHeight',
      `${wrapper.offsetHeight}px`,
    );
  });
  footerObserver.observe(wrapper);
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty(
      '--pageReader-footerHeight',
      `${wrapper.offsetHeight}px`,
    );
  });
  return wrapper;
};

// The fade delay and opacity ranges duplicate TTS_CONTROLLER_FADE_DELAY and
// TTS_CONTROLLER_FADE_OPACITY in src/hooks/persisted/useSettings.ts, because a
// browser script cannot import them.
const clampSetting = (value, min, max, fallback) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;

const controllerSettings = () => {
  const settings = reader.readerSettings.val?.tts;
  return {
    rememberPosition: settings?.rememberControllerPosition === true,
    autoFade: settings?.controllerAutoFade === true,
    delayMs: clampSetting(settings?.controllerFadeDelaySec, 1, 10, 3) * 1000,
    opacity: clampSetting(settings?.controllerFadeOpacity, 0.2, 0.7, 0.3),
  };
};

const currentOrientation = () =>
  window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';

const CONTROLLER_MARGIN = 8;

const TTSController = () => {
  let controllerElement = null;
  let hoverElement = null;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let moved = false;
  const collapsed = van.state(true);
  // Kept in VanJS state so the bindings write it back on every re-render; an
  // inline style set by hand would be erased when general settings change.
  const position = van.state(null);
  const dragging = van.state(false);
  // Hides the controller for the one frame between restoring a saved position
  // and clamping it, so a clamp correction is never seen as a jump.
  const positioning = van.state(false);
  const faded = van.state(false);
  // Keeps a first `loading` (play pressed, no audio yet) from counting as
  // playback; only a `loading` after `playing` (auto-advance) keeps the fade.
  const wasPlayingBeforeLoading = van.state(false);
  let fadeTimer = 0;
  let savedPositions = window.initialReaderConfig?.controllerPositions ?? {};
  let lastOrientation = currentOrientation();
  let collapseButtonElement = null;
  let lastBubbleTouchEnd = 0;

  const stopEvent = e => {
    e.preventDefault();
    e.stopPropagation();
  };

  const clampPosition = (left, top, width, height) => {
    const maxLeft = Math.max(
      CONTROLLER_MARGIN,
      window.innerWidth - width - CONTROLLER_MARGIN,
    );
    const maxTop = Math.max(
      CONTROLLER_MARGIN,
      window.innerHeight - height - CONTROLLER_MARGIN,
    );
    return {
      left: Math.min(maxLeft, Math.max(CONTROLLER_MARGIN, left)),
      top: Math.min(maxTop, Math.max(CONTROLLER_MARGIN, top)),
    };
  };

  const setControllerPosition = touch => {
    position.val = clampPosition(
      touch.clientX - dragOffsetX,
      touch.clientY - dragOffsetY,
      controllerElement.offsetWidth,
      controllerElement.offsetHeight,
    );
  };

  // VanJS applies binding updates asynchronously, so right after position.val
  // changes the element's box still shows the old place. Measure from the
  // state when it is set, and from the box only for the CSS default position.
  const clampControllerToViewport = () => {
    if (position.val) {
      position.val = clampPosition(
        position.val.left,
        position.val.top,
        controllerElement.offsetWidth,
        controllerElement.offsetHeight,
      );
      return;
    }
    const bounds = controllerElement.getBoundingClientRect();
    position.val = clampPosition(
      bounds.left,
      bounds.top,
      bounds.width,
      bounds.height,
    );
  };

  const setCollapsed = value => {
    collapsed.val = value;
    collapseButtonElement.setAttribute(
      'aria-label',
      collapsed.val
        ? 'Expand text-to-speech controls'
        : 'Minimize text-to-speech controls',
    );
    collapseButtonElement.innerHTML = collapsed.val
      ? textToSpeechIcon
      : minimizeIcon;
    requestAnimationFrame(clampControllerToViewport);
  };

  const startDragAt = touch => {
    const bounds = controllerElement.getBoundingClientRect();
    dragOffsetX = touch.clientX - (position.val?.left ?? bounds.left);
    dragOffsetY = touch.clientY - (position.val?.top ?? bounds.top);
    moved = false;
    dragging.val = true;
  };

  const startDrag = e => {
    stopEvent(e);
    startDragAt(e.changedTouches[0]);
  };

  const moveDrag = e => {
    stopEvent(e);
    const touch = e.changedTouches[0];

    moved = true;
    setControllerPosition(touch);

    const newHoverElement = document
      .elementsFromPoint(touch.clientX, touch.clientY)
      .find(
        element =>
          !element.closest('#TTS-Controller') &&
          !element.id.includes('scrollbar') &&
          tts.readable(element),
      );
    hoverElement?.classList.remove('highlight');
    hoverElement = newHoverElement ?? null;
    hoverElement?.classList.add('highlight');
  };

  const postMoved = () => {
    if (!position.val) {
      return;
    }
    reader.post({
      type: 'tts-controller-moved',
      data: {
        left: position.val.left,
        top: position.val.top,
        orientation: currentOrientation(),
      },
    });
  };

  const endDrag = e => {
    stopEvent(e);
    dragging.val = false;
    if (moved && e.type === 'touchend') {
      postMoved();
    }

    if (moved && hoverElement && reader.generalSettings.val.TTSEnable) {
      tts.start(hoverElement);
    }
    hoverElement?.classList.remove('highlight');
    hoverElement = null;
    moved = false;
  };

  const startBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    const touch = e.changedTouches[0];
    startDragAt(touch);
    dragStartX = touch.clientX;
    dragStartY = touch.clientY;
  };

  const moveBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    const touch = e.changedTouches[0];
    if (
      !moved &&
      Math.hypot(touch.clientX - dragStartX, touch.clientY - dragStartY) < 6
    ) {
      return;
    }
    moved = true;
    setControllerPosition(touch);
  };

  const finishBubbleDrag = () => {
    dragging.val = false;
    moved = false;
  };

  const endBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    const shouldExpand = !moved;
    lastBubbleTouchEnd = Date.now();
    finishBubbleDrag();
    if (shouldExpand) {
      setCollapsed(false);
    } else {
      postMoved();
    }
  };

  const cancelBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    lastBubbleTouchEnd = Date.now();
    finishBubbleDrag();
  };

  const toggleCollapsed = e => {
    e.stopPropagation();
    if (Date.now() - lastBubbleTouchEnd < 500) {
      return;
    }
    setCollapsed(!collapsed.val);
  };

  const runCommand = command => e => {
    e.stopPropagation();
    if (reader.generalSettings.val.TTSEnable) {
      command();
    }
  };

  collapseButtonElement = button({
    type: 'button',
    class: 'tts-collapse-toggle',
    'aria-label': 'Expand text-to-speech controls',
    innerHTML: textToSpeechIcon,
    ontouchstart: startBubbleDrag,
    ontouchmove: moveBubbleDrag,
    ontouchend: endBubbleDrag,
    ontouchcancel: cancelBubbleDrag,
    onclick: toggleCollapsed,
  });

  const initialPosition = savedPositions[currentOrientation()];
  if (initialPosition) {
    // Set before the element is built, so the first paint is already there.
    position.val = { left: initialPosition.left, top: initialPosition.top };
    positioning.val = true;
  }

  controllerElement = div(
    {
      id: 'TTS-Controller',
      class: () =>
        [
          reader.generalSettings.val.TTSEnable ? '' : 'hidden',
          collapsed.val ? 'collapsed' : '',
          dragging.val ? 'active' : '',
          positioning.val ? 'tts-positioning' : '',
          faded.val ? 'faded' : '',
          controllerSettings().autoFade ? 'auto-fade' : '',
        ]
          .filter(Boolean)
          .join(' '),
      style: () => {
        if (!reader.generalSettings.val.TTSEnable) {
          return 'pointer-events: none; display: none !important; opacity: 0; transition: none;';
        }
        const placed = position.val;
        const fadedOpacity = `--tts-controller-faded-opacity: ${
          controllerSettings().opacity
        };`;
        return placed
          ? `pointer-events: auto; left: ${placed.left}px; top: ${placed.top}px; right: auto; bottom: auto; ${fadedOpacity}`
          : `pointer-events: auto; ${fadedOpacity}`;
      },
      onclick: e => e.stopPropagation(),
    },
    button({
      type: 'button',
      class: 'tts-drag-handle',
      'aria-label': 'Move text-to-speech controls',
      innerHTML: dragHandleIcon,
      ontouchstart: startDrag,
      ontouchmove: moveDrag,
      ontouchend: endDrag,
      ontouchcancel: endDrag,
      onclick: stopEvent,
    }),
    collapseButtonElement,
    button({
      type: 'button',
      class: 'tts-control-button',
      'aria-label': 'Previous paragraph',
      innerHTML: previousParagraphIcon,
      onclick: runCommand(() => tts.previous()),
    }),
    button({
      id: 'TTS-PlayPause',
      type: 'button',
      class: 'tts-control-button tts-play-pause',
      'aria-label': 'Play text-to-speech',
      innerHTML: resumeIcon,
      onclick: runCommand(() => {
        if (tts.reading) {
          tts.pause();
        } else if (tts.started) {
          tts.resume();
        } else {
          tts.start();
        }
      }),
    }),
    button({
      type: 'button',
      class: 'tts-control-button',
      'aria-label': 'Next paragraph',
      innerHTML: nextParagraphIcon,
      onclick: runCommand(() => tts.next()),
    }),
    button({
      id: 'TTS-SleepTimer',
      type: 'button',
      class: 'tts-control-button tts-sleep-timer',
      'aria-label': 'Set sleep timer',
      innerHTML: sleepTimerIcon,
      onclick: runCommand(() => reader.post({ type: 'tts-sleep-timer' })),
    }),
    span({ id: 'TTS-TimerStatus', 'aria-hidden': 'true' }),
    span({ id: 'TTS-Progress', 'aria-hidden': 'true' }),
  );

  if (initialPosition) {
    requestAnimationFrame(() => {
      clampControllerToViewport();
      positioning.val = false;
    });
  }

  // A page rebuilt during a TTS auto-advance starts faded. These values must
  // be in place before the fade derives below run for the first time.
  if (window.initialReaderConfig?.controllerStartFaded) {
    faded.val = true;
    wasPlayingBeforeLoading.val = true;
    tts.playbackStateVan.val = 'loading';
  }

  const startFadeTimer = () => {
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      faded.val = true;
    }, controllerSettings().delayMs);
  };

  const eligible = van.derive(
    () =>
      controllerSettings().autoFade &&
      reader.generalSettings.val.TTSEnable &&
      collapsed.val &&
      !dragging.val &&
      (tts.playbackStateVan.val === 'playing' ||
        tts.playbackStateVan.val === 'loading') &&
      wasPlayingBeforeLoading.val,
  );

  // Only a change in `eligible` starts or stops the fade; the first run is not
  // a change, so a page that starts faded stays faded with no timer.
  let wasEligible;
  van.derive(() => {
    const isEligible = eligible.val;
    if (wasEligible === undefined) {
      wasEligible = isEligible;
      if (!isEligible) {
        faded.val = false;
      }
      return;
    }
    if (isEligible && !wasEligible) {
      startFadeTimer();
    } else if (!isEligible && wasEligible) {
      clearTimeout(fadeTimer);
      faded.val = false;
    }
    wasEligible = isEligible;
  });

  van.derive(() => {
    const state = tts.playbackStateVan.val;
    if (state === 'playing') {
      wasPlayingBeforeLoading.val = true;
    } else if (state !== 'loading') {
      wasPlayingBeforeLoading.val = false;
    }
  });

  // Capture phase: the child buttons stop propagation of their own events.
  // Neither listener stops the event, so the tap still does its normal job.
  const revealController = () => {
    faded.val = false;
    clearTimeout(fadeTimer);
    if (eligible.val) {
      startFadeTimer();
    }
  };
  controllerElement.addEventListener('touchstart', revealController, {
    capture: true,
  });
  controllerElement.addEventListener('click', revealController, {
    capture: true,
  });

  reader.setControllerPositions = positions => {
    savedPositions = positions ?? {};
  };

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      const orientation = currentOrientation();
      if (
        controllerSettings().rememberPosition &&
        orientation !== lastOrientation
      ) {
        const saved = savedPositions[orientation];
        position.val = saved ? { left: saved.left, top: saved.top } : null;
      }
      lastOrientation = orientation;
      // A controller at its CSS default position follows the stylesheet.
      if (position.val) {
        clampControllerToViewport();
      }
    });
  });

  return controllerElement;
};

const ReaderUI = () => {
  return div(
    ToolWrapper(),
    TTSController(),
    ModalWrapper(),
    Footer(),
    ChapterEnding(),
  );
};

van.add(document.getElementById('reader-ui'), ReaderUI());
