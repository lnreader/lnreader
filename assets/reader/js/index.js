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

const ImageModal = ({ src, onClose }) => {
  const toolbarButton = ({ id, icon, label, onclick }) =>
    button({
      id,
      'class': 'Image-Modal-button',
      'aria-label': label,
      'title': label,
      'innerHTML': icon,
      'onclick': e => {
        e.stopPropagation();
        onclick();
      },
    });
  return div(
    {
      id: 'Image-Modal',
      class: () => (src.val ? 'show' : ''),
      onclick: e => {
        if (e.target.id !== 'Image-Modal-img') {
          e.stopPropagation();
          onClose();
        }
      },
    },
    img({
      id: 'Image-Modal-img',
      src: src,
      alt: () => (src.val ? `Cant not render image from ${src.val}` : ''),
    }),
    div(
      { id: 'Image-Modal-toolbar' },
      toolbarButton({
        id: 'Image-Modal-save',
        icon: downloadIcon,
        label: reader.strings.saveImage,
        onclick: () => reader.post({ type: 'save-image', data: src.val }),
      }),
      toolbarButton({
        id: 'Image-Modal-close',
        icon: closeIcon,
        label: reader.strings.close,
        onclick: onClose,
      }),
    ),
  );
};

const ModalWrapper = () => {
  const imgSrc = van.state('');
  const showImage = src => {
    imgSrc.val = src;
    document.documentElement.classList.add('image-modal-open');
    reader.viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=10',
    );
  };
  const hideImage = () => {
    imgSrc.val = '';
    document.documentElement.classList.remove('image-modal-open');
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
  return div(ImageModal({ src: imgSrc, onClose: hideImage }));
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
  const showTopStatus = van.derive(
    () =>
      reader.generalSettings.val.showBatteryAndTime &&
      reader.generalSettings.val.batteryAndTimeAtTop === true,
  );
  const showBottomStatus = () =>
    reader.generalSettings.val.showBatteryAndTime && !showTopStatus.val;
  van.derive(() => {
    document.documentElement.classList.toggle(
      'reader-status-at-top',
      showTopStatus.val,
    );
    reader.refresh();
  });
  const battery = () => Math.ceil(reader.batteryLevel.val * 100) + '%';
  const topStatus = div(
    {
      id: 'reader-top-status',
      class: () => (showTopStatus.val ? 'reader-status-row' : 'd-none'),
    },
    div({ class: 'reader-footer-item' }, battery),
    div({ class: 'reader-footer-item' }, time),
  );
  const wrapper = div(
    {
      id: 'reader-footer-wrapper',
      class: () =>
        showBottomStatus() || reader.generalSettings.val.showScrollPercentage
          ? ''
          : 'd-none',
    },
    div(
      { id: 'reader-footer', class: 'reader-status-row' },

      div(
        {
          id: 'reader-battery',
          class: () =>
            `reader-footer-item ${showBottomStatus() ? '' : 'hidden'}`,
        },
        battery,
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
            `reader-footer-item ${showBottomStatus() ? '' : 'hidden'}`,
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
  return [topStatus, wrapper];
};

const TTSController = () => {
  let controllerElement = null;
  let hoverElement = null;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let moved = false;
  const collapsed = van.state(true);
  let collapseButtonElement = null;
  let lastBubbleTouchEnd = 0;
  // Last placed position in px, mirrored from `setControllerPosition` so a
  // drag can be persisted without waiting for layout.
  let lastLeft = 0;
  let lastTop = 0;

  /**
   * Margin kept around the controller. The position is persisted as its left
   * and top in viewport fractions, so it does not depend on the controller's
   * size.
   */
  const TTS_POSITION_MARGIN = 8;

  const readSavedControllerPosition = () => {
    const saved = reader.readerSettings.val.tts?.controllerPosition;
    if (
      !saved ||
      !Number.isFinite(saved.x) ||
      !Number.isFinite(saved.y) ||
      saved.x < 0 ||
      saved.x > 1 ||
      saved.y < 0 ||
      saved.y > 1
    ) {
      return null;
    }
    return saved;
  };

  const resolveControllerElement = () => {
    controllerElement ??= document.getElementById('TTS-Controller');
    return controllerElement;
  };

  const placeController = (left, top, width, height) => {
    const clamp = (value, max) =>
      Math.min(
        Math.max(TTS_POSITION_MARGIN, max - TTS_POSITION_MARGIN),
        Math.max(TTS_POSITION_MARGIN, value),
      );
    const placed = {
      left: clamp(left, window.innerWidth - width),
      top: clamp(top, window.innerHeight - height),
    };
    controllerElement.style.left = `${placed.left}px`;
    controllerElement.style.top = `${placed.top}px`;
    controllerElement.style.right = 'auto';
    controllerElement.style.bottom = 'auto';
    return placed;
  };

  const applyControllerPosition = position => {
    const element = resolveControllerElement();
    if (!element) {
      return;
    }
    placeController(
      position.x * window.innerWidth,
      position.y * window.innerHeight,
      element.offsetWidth,
      element.offsetHeight,
    );
  };

  const restoreControllerPosition = () => {
    const saved = readSavedControllerPosition();
    if (saved) {
      applyControllerPosition(saved);
    }
    return saved;
  };

  const persistControllerPosition = () => {
    const round = value => Math.round(value * 10000) / 10000;
    const position = {
      x: round(lastLeft / window.innerWidth),
      y: round(lastTop / window.innerHeight),
    };
    const settings = reader.readerSettings.val;
    settings.tts = { ...settings.tts, controllerPosition: position };
    reader.post({ type: 'tts-position', data: position });
  };

  const stopEvent = e => {
    e.preventDefault();
    e.stopPropagation();
  };

  const setControllerPosition = touch => {
    const placed = placeController(
      touch.clientX - dragOffsetX,
      touch.clientY - dragOffsetY,
      controllerElement.offsetWidth,
      controllerElement.offsetHeight,
    );
    lastLeft = placed.left;
    lastTop = placed.top;
  };

  const dragController = touch => {
    if (
      !moved &&
      Math.hypot(touch.clientX - dragStartX, touch.clientY - dragStartY) < 6
    ) {
      return false;
    }
    moved = true;
    setControllerPosition(touch);
    return true;
  };

  const clampControllerToViewport = () => {
    const bounds = controllerElement.getBoundingClientRect();
    placeController(bounds.left, bounds.top, bounds.width, bounds.height);
  };

  const repositionController = () => {
    if (!restoreControllerPosition()) {
      clampControllerToViewport();
    }
  };

  const setCollapsed = value => {
    collapsed.val = value;
    controllerElement ??= document.getElementById('TTS-Controller');
    collapseButtonElement ??= controllerElement.querySelector(
      '.tts-collapse-toggle',
    );
    collapseButtonElement.setAttribute(
      'aria-label',
      collapsed.val
        ? 'Expand text-to-speech controls'
        : 'Minimize text-to-speech controls',
    );
    collapseButtonElement.innerHTML = collapsed.val
      ? textToSpeechIcon
      : minimizeIcon;
    requestAnimationFrame(repositionController);
  };

  const startDrag = e => {
    stopEvent(e);
    controllerElement ??= document.getElementById('TTS-Controller');
    const touch = e.changedTouches[0];
    const bounds = controllerElement.getBoundingClientRect();
    dragOffsetX = touch.clientX - bounds.left;
    dragOffsetY = touch.clientY - bounds.top;
    dragStartX = touch.clientX;
    dragStartY = touch.clientY;
    moved = false;
    controllerElement.classList.add('active');
    controllerElement.style.transition = 'none';
  };

  const moveDrag = e => {
    stopEvent(e);
    const touch = e.changedTouches[0];
    if (!dragController(touch)) {
      return;
    }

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

  const endDrag = e => {
    stopEvent(e);
    controllerElement.classList.remove('active');
    controllerElement.style.transition = '';

    if (moved && e.type === 'touchend') {
      persistControllerPosition();
    }
    if (moved && hoverElement && reader.generalSettings.val.TTSEnable) {
      tts.start(hoverElement);
    }
    hoverElement?.classList.remove('highlight');
    hoverElement = null;
    moved = false;
  };

  const startBubbleDrag = e => {
    if (collapsed.val) {
      startDrag(e);
    }
  };

  const moveBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    dragController(e.changedTouches[0]);
  };

  const finishBubbleDrag = () => {
    controllerElement.classList.remove('active');
    controllerElement.style.transition = '';
    moved = false;
  };

  const endBubbleDrag = e => {
    if (!collapsed.val) {
      return;
    }
    stopEvent(e);
    const shouldExpand = !moved;
    if (moved) {
      persistControllerPosition();
    }
    lastBubbleTouchEnd = Date.now();
    finishBubbleDrag();
    if (shouldExpand) {
      setCollapsed(false);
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

  // Chapters are swapped into the loaded page, so the saved position is
  // re-applied on swaps, resizes and when TTS is switched on. Only drags save it.
  van.derive(() => {
    if (reader.generalSettings.val.TTSEnable) {
      requestAnimationFrame(restoreControllerPosition);
    }
  });
  document.addEventListener('ln:chapter-change', restoreControllerPosition);
  window.addEventListener('resize', () => {
    if (controllerElement) {
      repositionController();
    }
  });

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

  return div(
    {
      id: 'TTS-Controller',
      class: () =>
        [
          reader.generalSettings.val.TTSEnable ? '' : 'hidden',
          collapsed.val ? 'collapsed' : '',
        ]
          .filter(Boolean)
          .join(' '),
      style: () =>
        reader.generalSettings.val.TTSEnable
          ? 'pointer-events: auto;'
          : 'pointer-events: none; display: none !important; opacity: 0; transition: none;',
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
