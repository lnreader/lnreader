window.onUserInteraction = (() => {
  let groupStart = 0;
  // Group multiple interactions within a short time frame to avoid excessive calls
  const groupTime = 3000;
  return () => {
    let now = Date.now();
    if (now - groupStart < groupTime) {
      // We're inside the group
    } else {
      // We're the first in a while
      groupStart = now;
      reader.post({ type: 'interaction' });
    }
  };
})();

/* eslint-disable no-console */
window.reader = new (function () {
  const {
    readerSettings,
    chapterGeneralSettings,
    novel,
    chapter,
    batteryLevel,
    autoSaveInterval,
    DEBUG,
    strings,
  } = initialReaderConfig;

  // state
  this.hidden = van.state(true);
  this.batteryLevel = van.state(batteryLevel);
  this.readerSettings = van.state(readerSettings);
  this.generalSettings = van.state(chapterGeneralSettings);
  this.scrollBehavior = () =>
    this.generalSettings.val.pageReaderDisableAnimation ? 'auto' : 'smooth';
  /**
   * Bumped whenever the app pushes new adjacent chapters. The chapter is
   * rendered before its neighbours are known, so any UI that depends on them
   * has to read this state to re-render when they arrive.
   */
  this.adjacentVersion = van.state(0);
  /**
   * Bumped whenever a new chapter is swapped into the loaded page, for UI that
   * renders per-chapter text (e.g. the "finished" line).
   */
  this.chapterVersion = van.state(0);

  this.chapterElement = document.querySelector('#LNReader-chapter');
  this.selection = window.getSelection();
  this.viewport = document.querySelector('meta[name=viewport]');

  this.novel = novel;
  this.chapter = chapter;
  this.nextChapter = undefined;
  this.prevChapter = undefined;
  this.strings = strings;

  /** Called by the app once the neighbouring chapters have been resolved. */
  this.setAdjacentChapters = ({
    chapterId,
    nextChapter,
    prevChapter,
    strings: texts,
  }) => {
    if (chapterId != null && chapterId !== this.chapter.id) return;
    this.nextChapter = nextChapter ?? undefined;
    this.prevChapter = prevChapter ?? undefined;
    Object.assign(this.strings, texts);
    this.adjacentVersion.val++;
  };
  this.autoSaveInterval = autoSaveInterval;

  /**
   * The chapters in the document, in reading order. Only infinite scrolling
   * ever appends to it; `chapter` and `chapterElement` always point at the
   * one being read.
   */
  this.segments = [
    {
      chapter,
      element: this.chapterElement,
      rawHTML: this.chapterElement.innerHTML,
    },
  ];
  /**
   * The segment of the document's own `#LNReader-chapter` element. Infinite
   * scrolling can drop it from `segments`, but paged mode always lays out the
   * current chapter in it.
   */
  this.hostSegment = this.segments[0];
  let translationLanguage = initialReaderConfig.translationLanguage || '';
  // Older cached chapters use dir="auto", which misclassifies paragraphs that
  // start with a Latin name. Keep direction local to each translated block.
  this.applyTranslationLanguage = element => {
    if (!translationLanguage) return;
    const language = translationLanguage.replace(/_/g, '-');
    const rtl = /^(ar|fa|he|iw|ur|ps|sd|ug|yi)(-|$)/i.test(language);
    for (const block of element.querySelectorAll('.translated-text')) {
      block.lang = language;
      block.dir = rtl ? 'rtl' : 'ltr';
    }
  };
  this.applyTranslationLanguage(this.chapterElement);

  const refreshTypography = () => {
    // The initial derive runs before the reader has finished constructing.
    if (!window.reader) return;
    if (this.generalSettings.val.pageReader) {
      schedulePageCalculation();
    } else {
      // Scroll progress and the seekbar both use the measured chapter height.
      this.refresh();
      window.dispatchEvent(new Event('reader-position-restored'));
    }
  };

  let searchScope = 'both';
  let speechScope = 'both';
  this.acceptsText = (element, forSpeech) => {
    if (element.closest('script, style, [hidden]')) return false;
    const block = element.closest('.original-text, .translated-text');
    if (!block) return true; // An untranslated fallback stays usable offline.
    const scope = forSpeech ? speechScope : searchScope;
    const original = block.classList.contains('original-text');
    return (
      (scope === 'both' || scope === (original ? 'original' : 'translation')) &&
      getComputedStyle(block).display !== 'none'
    );
  };
  this.setTranslationStyle = (
    css,
    language,
    search = 'both',
    speech = 'both',
  ) => {
    const style = document.getElementById('ln-translation-css');
    if (!style) return;
    const changed =
      style.textContent !== css || language !== translationLanguage;
    const visibilityChanged =
      language !== translationLanguage ||
      style.textContent.includes('.original-text') !==
        css.includes('.original-text');
    const refreshSearch = visibilityChanged || search !== searchScope;
    const refreshSpeech = visibilityChanged || speech !== speechScope;
    searchScope = search;
    speechScope = speech;
    if (refreshSpeech && window.tts?.started) tts.stop();
    const updateSearch = () => {
      if (!refreshSearch || !window.readerSearch) return;
      readerSearch.invalidateCache();
      if (readerSearch.query) readerSearch.search(readerSearch.query);
    };
    if (!changed) return updateSearch();
    // Switching between dual and translated-only can halve the document height.
    // Anchor to the translation that remains visible in both views.
    const current =
      !this.generalSettings.val.pageReader &&
      document
        .elementFromPoint?.(innerWidth / 2, innerHeight / 3)
        ?.closest('.original-text, .translated-text');
    const anchor =
      current && current.matches('.original-text')
        ? current.nextElementSibling
        : current;
    const top = anchor && anchor.getBoundingClientRect().top;
    if (translationLanguage !== language) {
      translationLanguage = language;
      for (const segment of this.segments) {
        this.applyTranslationLanguage(segment.element);
      }
    }
    style.textContent = css;
    updateSearch();
    refreshTypography();
    if (anchor && anchor.getClientRects().length) {
      window.scrollBy({
        top: anchor.getBoundingClientRect().top - top,
        behavior: 'instant',
      });
    }
  };
  Object.defineProperty(this, 'rawHTML', {
    get: () => this.segments[0].rawHTML,
    set: value => {
      this.segments[0].rawHTML = value;
    },
  });

  //layout props
  this.paddingTop = parseInt(
    getComputedStyle(document.querySelector('body')).getPropertyValue(
      'padding-top',
    ),
    10,
  );
  /** Document offset the current chapter starts at, in scroll mode. */
  this.chapterTop = 0;
  this.chapterHeight = this.chapterElement.scrollHeight + this.paddingTop;
  this.layoutHeight = window.innerHeight;
  this.layoutWidth = window.innerWidth;

  this.layoutEvent = undefined;
  this.chapterEndingVisible = van.state(false);

  this.post = obj => window.ReactNativeWebView.postMessage(JSON.stringify(obj));

  /** Document offset each chapter ends at, in scroll mode. */
  this.chapterEnds = () =>
    this.segments.map(segment =>
      segment === this.hostSegment
        ? this.paddingTop + segment.element.scrollHeight
        : segment.element.getBoundingClientRect().bottom + window.scrollY,
    );

  this.measureChapter = (ends = this.chapterEnds()) => {
    const index = Math.max(
      0,
      this.segments.findIndex(
        segment => segment.element === this.chapterElement,
      ),
    );
    this.chapterTop = index > 0 ? ends[index - 1] : 0;
    this.chapterHeight = ends[index] - this.chapterTop;
  };

  this.refresh = () => {
    this.layoutHeight = window.innerHeight;
    this.layoutWidth = window.innerWidth;
    this.paddingTop =
      parseFloat(
        getComputedStyle(document.body).getPropertyValue('padding-top'),
      ) || 0;
    if (this.generalSettings.val.pageReader) {
      this.chapterWidth = this.chapterElement.scrollWidth;
    } else {
      this.measureChapter();
    }
  };

  let loadedFontFamily = readerSettings.fontFamily || '';
  van.derive(() => {
    const settings = this.readerSettings.val;
    document.documentElement.style.setProperty(
      '--readerSettings-theme',
      settings.theme,
    );
    document.documentElement.style.setProperty(
      '--readerSettings-padding',
      settings.padding + 'px',
    );
    document.documentElement.style.setProperty(
      '--readerSettings-textSize',
      settings.textSize + 'px',
    );
    document.documentElement.style.setProperty(
      '--readerSettings-textColor',
      settings.textColor,
    );
    document.documentElement.style.setProperty(
      '--readerSettings-textAlign',
      settings.textAlign,
    );
    // Treat the reader's default left alignment as the start of an RTL line.
    // An explicit translation alignment in ln-translation-css still wins.
    document.documentElement.style.setProperty(
      '--readerSettings-rtlTextAlign',
      settings.textAlign === 'left' ? 'right' : settings.textAlign,
    );
    document.documentElement.style.setProperty(
      '--readerSettings-lineHeight',
      settings.lineHeight,
    );
    document.documentElement.style.setProperty(
      '--readerSettings-fontFamily',
      settings.fontFamily || 'sans-serif',
    );
    if (settings.fontFamily && settings.fontFamily !== loadedFontFamily) {
      loadedFontFamily = settings.fontFamily;
      new FontFace(
        settings.fontFamily,
        'url("file:///android_asset/fonts/' + settings.fontFamily + '.ttf")',
      )
        .load()
        .then(function (loadedFont) {
          document.fonts.add(loadedFont);
          refreshTypography();
        })
        .catch(() => {
          // The system fallback remains usable when the font is unavailable.
        });
    } else if (!settings.fontFamily && loadedFontFamily) {
      loadedFontFamily = '';
      // have no affect with a font declared in head
      document.fonts.forEach(fontFace => document.fonts.delete(fontFace));
    }
    refreshTypography();
  });

  document.onscrollend = () => {
    onUserInteraction();
    if (!this.generalSettings.val.pageReader) {
      window.continuousScroll.update();
      window.continuousScroll.trim();
      this.post({
        type: 'save',
        chapterId: this.chapter.id,
        data: parseInt(
          ((window.scrollY + this.layoutHeight - this.chapterTop) /
            this.chapterHeight) *
            100,
          10,
        ),
      });
    }
  };

  document.onpointerdown = () => onUserInteraction();
  document.onpointermove = () => onUserInteraction();
  document.onpointerup = () => onUserInteraction();

  if (DEBUG) {
    // eslint-disable-next-line no-global-assign, no-new-object
    console = new Object();
    console.log = function (...data) {
      reader.post({ 'type': 'console', 'msg': data?.join(' ') });
    };
    console.debug = console.log;
    console.info = console.log;
    console.warn = console.log;
    console.error = console.log;
  }
  // end reader
})();

window.tts = new (function () {
  this.readableNodeNames = [
    '#text',
    'B',
    'I',
    'SPAN',
    'EM',
    'BR',
    'STRONG',
    'A',
    'MARK',
  ];
  this.prevElement = null;
  this.currentElement = reader.chapterElement;
  this.started = false;
  this.reading = false;
  this.playbackState = 'idle';
  this.elementsRead = 0;
  this.totalElements = 0;
  this.allReadableElements = []; // Store all readable elements at start
  this.textQueue = []; // Flat list of normalized text for native fallback
  this.sleepTimerState = { active: false, expired: false };

  this.readable = element => {
    const ele = element ?? this.currentElement;
    if (reader.acceptsText?.(ele, true) === false) return false;
    // A cell or paragraph can contain both sides as inline spans. It must
    // never be queued as a single utterance across the two languages.
    if (ele.querySelector?.('.original-text, .translated-text')) return false;
    if (ele.matches?.('.original-text, .translated-text')) return true;
    if (
      ele.nodeName !== 'SPAN' &&
      this.readableNodeNames.includes(ele.nodeName)
    ) {
      return false;
    }
    if (!ele.hasChildNodes()) {
      return false;
    }
    for (let i = 0; i < ele.childNodes.length; i++) {
      if (!this.readableNodeNames.includes(ele.childNodes.item(i).nodeName)) {
        return false;
      }
    }
    return true;
  };

  this.normalizeText = text => {
    if (!text) return '';
    const normalized = text
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      // Dot runs are a character's hesitation or silence: fold them into a
      // single ellipsis so engines pause instead of saying "dot dot dot".
      .replace(/\.{2,}/g, '…')
      // Angle brackets wrapping a whole label (<Race: Human>) are decoration,
      // but < and > are also comparisons (HP<30%, 1 < 2), so only a wrapper that
      // touches no letter or digit outside and ends on a non-space inside goes.
      .replace(
        /(?<![\p{L}\p{N}<])<+((?:[^<>]|(?<=[-=])>)*[^\s<>])>+(?![\p{L}\p{N}>])/gu,
        ' $1 ',
      )
      // Drop only the decoration engines pronounce literally: brackets of
      // every script (Unicode Ps/Pe), asterisks (except 3*4), bullets, box
      // drawing, block elements, geometric shapes, bars, underscores, reference
      // and footnote marks, guillemets, emoji and flags, and the symbol and
      // dingbat blocks except gender, check, cross, arithmetic, card suit and
      // circled digit signs. A trailing variation selector or emoji joiner goes
      // too, so none is left behind.
      // Everything else, including sentence punctuation in any script, stays,
      // so a [?] marker keeps its question mark while the brackets go.
      .replace(
        /(?:(?<!\p{Nd})\*|\*(?!\p{Nd})|[\p{Ps}\p{Pe}＊⁎⁑⁂•‣◦⁃∙|｜_＿※†‡¶«»‹›])[\ufe0e\ufe0f]*|[\u231a\u231b\u2328\u23cf\u23e9-\u23f3\u23f8-\u23fa\u2500-\u263f\u2641\u2643-\u265f\u2668-\u2704\u2706-\u2712\u2715\u2719-\u274b\u274d-\u2775\u2794\u2798-\u27bf\u2b00-\u2bff\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f1e6}-\u{1f1ff}\u{1f300}-\u{1faff}](?:[\ufe0e\ufe0f]|\u200d[\u2640\u2642]?)*/gu,
        ' ',
      )
      .replace(/\s*([.,!?;:])\s*/g, '$1 ')
      .replace(/\s+/g, ' ')
      .trim()
      // Bracket removal can expose quotes that were wrapped in brackets
      // (e.g. ["Status"] -> "Status"); strip those too so the engine
      // does not speak them, while interior quotes stay untouched.
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      .trim();

    const dashOnlyText = normalized.replace(/\s/g, '');
    if (
      dashOnlyText.length >= 3 &&
      /^[\-‐‑‒–—―−⁓⸺⸻﹘﹣－]+$/u.test(dashOnlyText)
    ) {
      return '';
    }

    return normalized;
  };

  // if can find a readable node, else stop tts
  // FIXED: Added proper boundary checks to prevent stack overflow
  this.findNextTextNode = (depth = 0) => {
    // Prevent deep recursion
    if (depth > 500) {
      console.warn('TTS: findNextTextNode max depth reached');
      return false;
    }

    if (this.currentElement.isSameNode(reader.chapterElement) && this.started) {
      return false;
    } else {
      this.started = true;
    }

    // Safety check: ensure currentElement is valid
    if (!this.currentElement || !this.currentElement.nodeName) {
      return false;
    }

    // is read, have to go next or go back
    if (this.currentElement.isSameNode(this.prevElement)) {
      this.prevElement = this.currentElement;
      if (this.currentElement.nextElementSibling) {
        this.currentElement = this.currentElement.nextElementSibling;
        return this.findNextTextNode(depth + 1);
      } else if (
        this.currentElement.parentElement &&
        !this.currentElement.parentElement.isSameNode(document.body) &&
        !this.currentElement.parentElement.isSameNode(document.documentElement)
      ) {
        this.currentElement = this.currentElement.parentElement;
        return this.findNextTextNode(depth + 1);
      } else {
        return false;
      }
    } else {
      // can read? read it
      if (this.readable()) {
        return true;
      }
      if (
        !this.prevElement?.parentElement?.isSameNode(this.currentElement) &&
        this.currentElement.firstElementChild
      ) {
        // go deep
        this.prevElement = this.currentElement;
        this.currentElement = this.currentElement.firstElementChild;
        return this.findNextTextNode(depth + 1);
      } else if (this.currentElement.nextElementSibling) {
        this.prevElement = this.currentElement;
        this.currentElement = this.currentElement.nextElementSibling;
        return this.findNextTextNode(depth + 1);
      } else if (
        this.currentElement.parentElement &&
        !this.currentElement.parentElement.isSameNode(document.body) &&
        !this.currentElement.parentElement.isSameNode(document.documentElement)
      ) {
        this.prevElement = this.currentElement;
        this.currentElement = this.currentElement.parentElement;
        return this.findNextTextNode(depth + 1);
      } else {
        return false;
      }
    }
  };

  this.next = () => {
    if (!this.started) return;
    reader.post({ type: 'tts-command', data: { command: 'next' } });
  };

  this.previous = () => {
    if (!this.started) return;
    reader.post({ type: 'tts-command', data: { command: 'previous' } });
  };

  this.start = element => {
    const startElement = element ?? reader.chapterElement;
    this.initializeQueueFromChapter();

    const requestedIndex =
      element && element !== reader.chapterElement
        ? this.allReadableElements.indexOf(startElement)
        : 0;
    const startIndex = requestedIndex >= 0 ? requestedIndex : 0;

    this.reading = this.started;
    this.setActiveIndex(startIndex);
    reader.post({
      type: 'tts-queue',
      data: {
        queue: this.textQueue,
        startIndex,
      },
    });
  };

  // Get all readable elements in order
  this.getAllReadableElements = element => {
    const elements = [];
    const traverse = el => {
      if (!el) return;
      if (this.readable(el)) {
        elements.push(el);
        // innerText already includes readable descendants, so descending any
        // further would add overlapping text to the speech queue.
        return;
      }
      for (let i = 0; i < el.children.length; i++) {
        traverse(el.children[i]);
      }
    };
    traverse(element);
    return elements;
  };

  this.initializeQueueFromChapter = () => {
    const readableEntries = this.getAllReadableElements(reader.chapterElement)
      .map(readableElement => ({
        element: readableElement,
        text: this.normalizeText(
          readableElement.innerText ?? readableElement.textContent,
        ),
      }))
      .filter(entry => !!entry.text);
    this.allReadableElements = readableEntries.map(entry => entry.element);
    this.totalElements = this.allReadableElements.length;
    this.textQueue = readableEntries.map(entry => entry.text);
    this.started = this.totalElements > 0;
    return this.started;
  };

  this.resume = () => {
    if (!this.started) return;
    reader.post({ type: 'tts-command', data: { command: 'play' } });
  };

  this.pause = () => {
    if (!this.started) return;
    reader.post({ type: 'tts-command', data: { command: 'pause' } });
  };

  this.rewind = () => {
    if (!this.started) return;
    reader.post({ type: 'tts-command', data: { command: 'replay' } });
  };

  this.seekTo = index => {
    if (!this.started || !this.allReadableElements.length) return;
    const targetIndex = Math.max(0, Math.min(index, this.totalElements - 1));
    reader.post({
      type: 'tts-command',
      data: { command: 'seekTo', index: targetIndex },
    });
  };

  this.stop = () => {
    reader.post({ type: 'tts-command', data: { command: 'stop' } });
    this.reset();
  };

  this.reset = () => {
    this.currentElement?.classList?.remove('highlight');
    this.prevElement = null;
    this.currentElement = reader.chapterElement;
    this.started = false;
    this.reading = false;
    this.playbackState = 'idle';
    this.elementsRead = 0;
    this.totalElements = 0;
    this.allReadableElements = [];
    this.textQueue = [];
    const segment = reader.segments?.find(
      item => item.element === reader.chapterElement,
    );
    if (segment?.pendingTranslation) {
      const html = segment.pendingTranslation;
      const chapter = segment.chapter;
      segment.pendingTranslation = undefined;
      queueMicrotask(() => {
        if (segment.chapter === chapter && reader.segments.includes(segment)) {
          reader.replaceTranslation(chapter.id, html);
        }
      });
    }
    const playPauseButton = document.getElementById('TTS-PlayPause');
    if (playPauseButton) playPauseButton.innerHTML = resumeIcon;
    const progress = document.getElementById('TTS-Progress');
    if (progress) progress.textContent = '';
  };

  this.setActiveIndex = index => {
    const hasActiveSession =
      this.playbackState === 'loading' ||
      this.playbackState === 'playing' ||
      this.playbackState === 'paused';
    if (
      hasActiveSession &&
      (!this.started || !this.allReadableElements.length)
    ) {
      this.initializeQueueFromChapter();
    }
    if (!this.allReadableElements.length) return;
    const targetIndex = Math.max(0, Math.min(index, this.totalElements - 1));
    this.currentElement?.classList?.remove('highlight');
    this.currentElement = this.allReadableElements[targetIndex];
    this.elementsRead = targetIndex + 1;
    this.started = true;
    this.scrollToElement(this.currentElement);
    this.currentElement.classList.add('highlight');
    const progress = document.getElementById('TTS-Progress');
    if (progress) {
      progress.textContent = `${targetIndex + 1}/${this.totalElements}`;
    }
  };

  this.setPlaybackState = state => {
    this.playbackState = state;
    if (
      (state === 'loading' || state === 'playing' || state === 'paused') &&
      (!this.started || !this.allReadableElements.length)
    ) {
      this.initializeQueueFromChapter();
    }
    this.reading = state === 'playing';
    // Idle means the native player has no queue for this page: the app
    // stopped speech, or another reader took it. Play must send a new queue.
    if (state === 'error' || state === 'idle') {
      this.reset();
      return;
    }
    const playPauseButton = document.getElementById('TTS-PlayPause');
    if (playPauseButton) {
      playPauseButton.innerHTML = this.reading ? pauseIcon : resumeIcon;
    }
  };

  this.setSleepTimerState = timerState => {
    this.sleepTimerState = timerState ?? { active: false, expired: false };
    const button = document.getElementById('TTS-SleepTimer');
    const status = document.getElementById('TTS-TimerStatus');
    button?.classList?.toggle('active', this.sleepTimerState.active === true);
    if (!status) return;
    if (this.sleepTimerState.mode === 'duration') {
      const total = Math.max(0, this.sleepTimerState.remainingSeconds ?? 0);
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const seconds = Math.floor(total % 60);
      status.textContent = hours
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(
            seconds,
          ).padStart(2, '0')}`
        : `${minutes}:${String(seconds).padStart(2, '0')}`;
    } else if (this.sleepTimerState.mode === 'chapters') {
      status.textContent = `${this.sleepTimerState.remainingChapters ?? 0}ch`;
    } else {
      status.textContent = '';
    }
  };

  this.complete = () => {
    this.reading = false;
    if (
      reader.readerSettings.val.tts?.autoPageAdvance === true &&
      reader.nextChapter
    ) {
      reader.post({ type: 'next', autoStartTTS: true });
      return;
    }
    this.reset();
  };

  this.isElementInViewport = element => {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const windowHeight =
      window.innerHeight || document.documentElement.clientHeight;
    const windowWidth =
      window.innerWidth || document.documentElement.clientWidth;

    return (
      rect.top >= 0 &&
      rect.left >= 0 &&
      rect.bottom <= windowHeight &&
      rect.right <= windowWidth
    );
  };

  // UPDATED: Scroll to top or center based on settings with padding for notch/camera
  this.scrollToElement = element => {
    if (!element) return;
    // Check if element is partially visible (at least some part is in viewport)
    const rect = element.getBoundingClientRect();
    if (reader.generalSettings.val.pageReader) {
      const relativePage = Math.floor(
        (rect.left + rect.width / 2) / reader.layoutWidth,
      );
      pageReader.movePage(
        Math.max(
          0,
          Math.min(
            pageReader.totalPages.val - 1,
            pageReader.page.val + relativePage,
          ),
        ),
      );
      return;
    }
    const windowHeight =
      window.innerHeight || document.documentElement.clientHeight;
    const isPartiallyVisible =
      rect.top < windowHeight &&
      rect.bottom > 0 &&
      rect.left < window.innerWidth &&
      rect.right > 0;

    // Only scroll if element is not visible or barely visible
    if (!isPartiallyVisible || rect.top < 0 || rect.bottom > windowHeight) {
      // Check scrollToTop setting (default to true for better reading experience)
      const scrollToTop = reader.readerSettings.val.tts?.scrollToTop !== false;

      if (scrollToTop) {
        // Scroll to top with padding for notch/camera (80px from top)
        const elementTop =
          element.getBoundingClientRect().top + window.pageYOffset;
        const offsetPosition = elementTop - 80; // 80px padding for notch/camera

        window.scrollTo({
          top: offsetPosition,
          behavior: reader.scrollBehavior(),
        });
      } else {
        // Center scroll (original behavior)
        element.scrollIntoView({
          behavior: reader.scrollBehavior(),
          block: 'center',
          inline: 'nearest',
        });
      }
    }
  };

  this.speak = () => {
    this.rewind();
  };
})();

// Watch for TTSEnable changes and stop TTS when disabled
van.derive(() => {
  if (!reader.generalSettings.val.TTSEnable && window.tts) {
    if (tts.reading || tts.started) {
      tts.stop();
    }
  }
});

window.pageReader = new (function () {
  const config =
    typeof initialPageReaderConfig === 'undefined'
      ? {}
      : initialPageReaderConfig;
  this.page = van.state(0);
  this.totalPages = van.state(0);
  this.ignoreClickUntil = 0;
  this.chapterNavigationPending = false;
  this.navigationTimer = undefined;
  this.chapterEndingVisible = van.state(
    config.nextChapterScreenVisible === true,
  );
  this.chapterEnding = document.getElementsByClassName('transition-chapter')[0];

  this.showChapterEnding = (bool, instant, left) => {
    if (!this.chapterEnding) {
      this.chapterEnding =
        document.getElementsByClassName('transition-chapter')[0];
      if (!this.chapterEnding) return;
    }
    const noAnim = Boolean(
      reader.generalSettings?.val?.pageReaderDisableAnimation,
    );
    this.chapterEnding.style.transition = 'unset';
    if (bool) {
      if (instant || noAnim) {
        this.chapterEnding.style.transform = 'translateX(-100vw)';
      } else {
        this.chapterEnding.style.transform = `translateX(${left ? -200 : 0}vw)`;
        requestAnimationFrame(() => {
          this.chapterEnding.style.transition = 'transform 200ms';
          this.chapterEnding.style.transform = 'translateX(-100vw)';
        });
      }
      this.chapterEndingVisible.val = true;
    } else {
      if (!instant && !noAnim) {
        this.chapterEnding.style.transition = 'transform 200ms';
      }
      this.chapterEnding.style.transform = `translateX(${left ? -200 : 0}vw)`;
      this.chapterEndingVisible.val = false;
    }
  };

  this.movePage = (destPage, { interaction = true, save = true } = {}) => {
    if (interaction) {
      onUserInteraction();
    }
    if (this.chapterEndingVisible.val) {
      if (this.chapterNavigationPending) {
        return;
      }
      if (destPage < 0) {
        this.showChapterEnding(false);
        return;
      }
      this.showChapterEnding(false, false, true);
      return;
    }
    destPage = parseInt(destPage, 10);
    const noAnim = Boolean(
      reader.generalSettings?.val?.pageReaderDisableAnimation,
    );
    if (destPage < 0) {
      if (!reader.prevChapter) return;
      document.getElementsByClassName('transition-chapter')[0].innerText =
        reader.prevChapter.name;
      this.showChapterEnding(true, noAnim, true);
      this.chapterNavigationPending = true;
      clearTimeout(this.navigationTimer);
      this.navigationTimer = setTimeout(
        () => {
          reader.post({ type: 'prev' });
        },
        noAnim ? 0 : 200,
      );
      return;
    }
    if (destPage >= this.totalPages.val) {
      if (!reader.nextChapter) return;
      document.getElementsByClassName('transition-chapter')[0].innerText =
        reader.nextChapter.name;
      this.showChapterEnding(true, noAnim);
      this.chapterNavigationPending = true;
      clearTimeout(this.navigationTimer);
      this.navigationTimer = setTimeout(
        () => {
          reader.post({ type: 'next' });
        },
        noAnim ? 0 : 200,
      );
      return;
    }
    this.page.val = destPage;
    reader.chapterElement.style.transform =
      'translateX(-' + destPage * 100 + '%)';

    const newProgress = parseInt(
      ((this.page.val + 1) / this.totalPages.val) * 100,
      10,
    );

    if (save && newProgress > reader.chapter.progress) {
      reader.chapter.progress = newProgress;
      reader.post({
        type: 'save',
        chapterId: reader.chapter.id,
        data: newProgress,
      });
    }
  };

  this.repaginate = ratio => {
    const previousTotal = this.totalPages.val;
    const currentRatio =
      previousTotal > 0 ? (this.page.val + 1) / previousTotal : 0;
    const positionRatio = Number.isFinite(ratio)
      ? ratio
      : currentRatio || reader.chapter.progress / 100;

    reader.refresh();
    const chapterStyle = getComputedStyle(reader.chapterElement);
    const horizontalPadding =
      (parseFloat(chapterStyle.paddingLeft) || 0) +
      (parseFloat(chapterStyle.paddingRight) || 0);
    this.totalPages.val = Math.max(
      1,
      Math.floor(
        (reader.chapterWidth + horizontalPadding) /
          (reader.chapterElement.clientWidth || reader.layoutWidth) +
          0.001,
      ),
    );

    if (this.chapterEndingVisible.val) {
      return;
    }

    const destination = Math.min(
      this.totalPages.val - 1,
      Math.max(
        0,
        Math.round(
          this.totalPages.val * Math.min(1, Math.max(0, positionRatio)),
        ) - 1,
      ),
    );
    this.movePage(destination, { interaction: false, save: false });
  };

  /** Puts the page reader in the state a freshly loaded chapter starts in. */
  this.resetForChapter = (chapterName, nextChapterScreenVisible) => {
    clearTimeout(this.navigationTimer);
    this.navigationTimer = undefined;
    this.chapterNavigationPending = false;
    this.page.val = 0;
    reader.chapterElement.style.removeProperty('transform');
    reader.chapterElement.style.removeProperty('transition');
    this.chapterEnding ??=
      document.getElementsByClassName('transition-chapter')[0];
    if (!this.chapterEnding) {
      this.chapterEndingVisible.val = false;
      return;
    }
    this.chapterEnding.innerText = chapterName;
    this.chapterEnding.style.display = reader.generalSettings.val.pageReader
      ? ''
      : 'none';
    this.showChapterEnding(nextChapterScreenVisible, true);
  };

  van.derive(() => {
    // ignore if initial or other states change
    if (
      reader.generalSettings.val.pageReader ===
      reader.generalSettings.oldVal.pageReader
    ) {
      return;
    }
    if (reader.generalSettings.val.pageReader) {
      // A pending translation can grow the page count before the frame
      // runs. Anchor the start to page one, even for a short preview.
      const ratio =
        window.scrollY <= reader.chapterTop
          ? 0
          : Math.min(
              0.99,
              (window.scrollY + reader.layoutHeight - reader.chapterTop) /
                reader.chapterHeight,
            );
      window.continuousScroll.collapse();
      document.body.classList.add('page-reader');
      requestAnimationFrame(() => this.repaginate(ratio));
    } else {
      const ratio =
        this.totalPages.val > 0 ? (this.page.val + 1) / this.totalPages.val : 0;
      reader.chapterElement.style.removeProperty('transform');
      reader.chapterElement.style.removeProperty('transition');
      document.body.classList.remove('page-reader');
      requestAnimationFrame(() => {
        reader.refresh();
        window.scrollTo({
          top: reader.chapterHeight * ratio - reader.layoutHeight,
          behavior: reader.scrollBehavior(),
        });
      });
    }
  });

  van.derive(() => {
    document.documentElement.classList.toggle(
      'no-animation',
      Boolean(reader.generalSettings.val.pageReaderDisableAnimation),
    );
    document.body.classList.toggle(
      'no-animation',
      Boolean(reader.generalSettings.val.pageReaderDisableAnimation),
    );
    reader.chapterElement?.style.removeProperty('transition');
    const chapterEnding =
      this.chapterEnding ||
      document.getElementsByClassName('transition-chapter')[0];
    chapterEnding?.style.removeProperty('transition');
  });
})();

/**
 * Infinite scrolling. When the end of the last chapter in the document comes
 * close, the app is asked for the chapter after it, which is appended below so
 * reading carries on without leaving the page. Whichever chapter reaches the
 * top of the screen becomes the current one for progress, history and the
 * header. Only the chapter before the current one is kept above it, so a long
 * session does not keep growing the document.
 */
window.continuousScroll = new (function () {
  /** Chapters kept above the current one; older ones are dropped. */
  const KEEP_BEHIND = 1;
  /** 'idle' | 'loading' | 'error' | 'end' */
  this.status = van.state('idle');
  this.errorMessage = '';
  this.activeIndex = 0;

  const enabled = () =>
    Boolean(reader.generalSettings.val.infiniteScroll) &&
    !reader.generalSettings.val.pageReader;

  const activate = index => {
    if (index === this.activeIndex) {
      return;
    }
    // Scrolling down past the end of a chapter means it has been read; the
    // scroll that crossed it may never have reported its last screen.
    for (let i = this.activeIndex; i < index; i++) {
      reader.post({
        type: 'save',
        chapterId: reader.segments[i].chapter.id,
        data: 100,
      });
    }
    this.activeIndex = index;
    const segment = reader.segments[index];
    reader.chapter = segment.chapter;
    reader.chapterElement = segment.element;
    reader.setAdjacentChapters({ chapterId: segment.chapter.id });
    if (tts.started) {
      tts.reset();
    }
    window.readerSearch?.clear(false);
    reader.post({ type: 'chapter-change', chapterId: segment.chapter.id });
  };

  this.update = () => {
    if (reader.generalSettings.val.pageReader) {
      return;
    }
    const loadNext = enabled() && this.status.val === 'idle';
    if (reader.segments.length < 2 && !loadNext) {
      return;
    }
    const ends = reader.chapterEnds();
    if (reader.segments.length > 1) {
      const atBottom =
        window.scrollY + reader.layoutHeight >=
        document.documentElement.scrollHeight - 1;
      let index = reader.segments.length - 1;
      // A chapter shorter than the screen never reaches the top of it, so the
      // last one is current once the page cannot scroll any further.
      if (!atBottom) {
        while (index > 0 && ends[index - 1] > window.scrollY + 1) {
          index--;
        }
      }
      activate(index);
      reader.measureChapter(ends);
    }

    if (!loadNext) {
      return;
    }
    // Requested while about two screens are still left to read, so the next
    // chapter is usually in place before the reader gets there.
    if (window.scrollY + reader.layoutHeight * 3 < ends[ends.length - 1]) {
      return;
    }
    this.status.val = 'loading';
    reader.post({
      type: 'continuous-next',
      chapterId: reader.segments[reader.segments.length - 1].chapter.id,
    });
  };

  /**
   * Whether an answer from the app is for the request still outstanding. The
   * document can change in the meantime, for example by switching to paged
   * mode, which keeps only the current chapter.
   */
  const isAwaited = afterChapterId =>
    this.status.val === 'loading' &&
    !reader.generalSettings.val.pageReader &&
    reader.segments[reader.segments.length - 1].chapter.id === afterChapterId;

  this.append = ({ afterChapterId, chapter, html }) => {
    if (!isAwaited(afterChapterId)) {
      return;
    }
    const divider = document.createElement('div');
    divider.className = 'continuous-chapter-divider';
    divider.textContent = chapter.name;
    const element = document.createElement('div');
    element.className = 'LNReader-chapter-continued';
    element.dataset.chapterId = chapter.id;

    const segment = { chapter, element, divider, rawHTML: html };
    reader.renderChapterHTML(segment);
    const readerUI = document.getElementById('reader-ui');
    document.body.insertBefore(divider, readerUI);
    document.body.insertBefore(element, readerUI);
    try {
      window.lnApplyCustomJS?.(element, chapter);
    } catch (e) {
      console.error(e);
    }
    reader.attachChapterGestures(element);
    reader.segments.push(segment);

    this.status.val = 'idle';
    // A short chapter can leave the end close enough to need the next one.
    requestAnimationFrame(() => this.update());
  };

  this.end = afterChapterId => {
    if (isAwaited(afterChapterId)) {
      this.status.val = 'end';
    }
  };

  this.fail = (afterChapterId, message) => {
    if (isAwaited(afterChapterId)) {
      this.errorMessage = message || '';
      this.status.val = 'error';
    }
  };

  this.retry = () => {
    this.status.val = 'idle';
    this.update();
  };

  /**
   * Drops the chapters more than `KEEP_BEHIND` above the current one. Called
   * once scrolling has settled, and the scroll position is corrected so the
   * text on screen does not move.
   */
  this.trim = () => {
    const excess = this.activeIndex - KEEP_BEHIND;
    if (excess <= 0 || reader.generalSettings.val.pageReader) {
      return;
    }
    const anchor = reader.segments[this.activeIndex].element;
    const anchorTop = anchor.getBoundingClientRect().top;
    const dropped = reader.segments.splice(0, excess);
    for (const segment of dropped) {
      if (segment === reader.hostSegment) {
        segment.element.innerHTML = '';
        segment.appliedHTML = '';
        segment.element.style.display = 'none';
      } else {
        segment.divider.remove();
        segment.element.remove();
      }
    }
    this.activeIndex -= excess;
    window.scrollTo({
      top: window.scrollY + anchor.getBoundingClientRect().top - anchorTop,
      behavior: 'instant',
    });
    reader.measureChapter();
    reader.post({
      type: 'chapters-dropped',
      data: dropped.map(segment => segment.chapter.id),
    });
  };

  /** Paged mode lays out the current chapter alone, in the host element. */
  this.collapse = () => {
    // A request still outstanding is answered in paged mode and ignored, so it
    // must not block the next one once scroll mode is back.
    this.status.val = 'idle';
    const host = reader.hostSegment;
    const current = reader.segments[this.activeIndex];
    if (reader.segments.length === 1 && current === host) {
      return;
    }
    if (current !== host) {
      host.element.innerHTML = current.element.innerHTML;
      host.chapter = current.chapter;
      host.rawHTML = current.rawHTML;
      host.appliedHTML = current.appliedHTML;
    }
    host.element.style.removeProperty('display');
    document
      .querySelectorAll(
        '.continuous-chapter-divider, .LNReader-chapter-continued',
      )
      .forEach(element => element.remove());
    reader.segments = [host];
    reader.chapter = host.chapter;
    reader.chapterElement = host.element;
    this.activeIndex = 0;
    reader.refresh();
  };

  let wasContinuous = false;
  van.derive(() => {
    // Turned on at the end of a chapter there is nothing left to scroll, which
    // is otherwise what asks for the next chapter.
    if (reader.generalSettings.val.infiniteScroll) {
      requestAnimationFrame(() => this.update());
    } else if (wasContinuous && !reader.generalSettings.val.pageReader) {
      // Keep the visible chapter and reading position when changing modes.
      const offset = window.scrollY - reader.chapterTop;
      this.collapse();
      window.scrollTo({ top: Math.max(0, offset), behavior: 'instant' });
      window.readerSearch?.invalidateCache();
      if (window.tts?.started) tts.stop();
    }
    wasContinuous = Boolean(reader.generalSettings.val.infiniteScroll);
  });

  // The document can be rebuilt (for example after a theme change) while a
  // later chapter is current, so tell the app which chapter this one shows.
  reader.post({ type: 'chapter-change', chapterId: reader.chapter.id });
})();

/** Scroll offset the reading position was restored to, in scroll mode. */
let restoredScrollTop = null;
let positionRestored = false;
/**
 * Incremented for every chapter shown in this page. Deferred work captures it
 * and bails out once a newer chapter has been swapped in, so it can never act
 * on (or save progress for) the wrong chapter.
 */
let chapterGeneration = 0;

function calculatePages(behavior = 'instant') {
  if (reader.generalSettings.val.pageReader) {
    pageReader.repaginate(reader.chapter.progress / 100);
  } else {
    reader.refresh();
    restoredScrollTop =
      reader.chapterTop +
      (reader.chapterHeight * reader.chapter.progress) / 100 -
      reader.layoutHeight;
    window.scrollTo({ top: restoredScrollTop, behavior });
    window.dispatchEvent(new Event('reader-position-restored'));
  }
}

// `var`: the reader's settings derive calls this before these lines have run.
var pageCalculationFrame;
var pendingPageRatio;
function schedulePageCalculation(ratio) {
  if (Number.isFinite(ratio)) {
    pendingPageRatio = ratio;
  }
  if (
    pageCalculationFrame ||
    !window.pageReader ||
    !reader.generalSettings.val.pageReader
  ) {
    return;
  }
  pageCalculationFrame = requestAnimationFrame(() => {
    pageCalculationFrame = undefined;
    const nextRatio = pendingPageRatio;
    pendingPageRatio = undefined;
    pageReader.repaginate(nextRatio);
  });
}

const ro = new ResizeObserver(() => {
  if (pageReader.totalPages.val && reader.generalSettings.val.pageReader) {
    schedulePageCalculation();
  }
});
ro.observe(reader.chapterElement);
let imageLoadFrame;
reader.chapterElement.addEventListener(
  'load',
  () => {
    schedulePageCalculation();
    // A swapped-in chapter gets no window `load` event, so its images have to
    // correct the restored position themselves.
    if (imageLoadFrame || document.readyState !== 'complete') {
      return;
    }
    imageLoadFrame = requestAnimationFrame(() => {
      imageLoadFrame = undefined;
      correctReadingPosition();
    });
  },
  true,
);

let viewportResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(viewportResizeTimer);
  viewportResizeTimer = setTimeout(() => {
    if (reader.generalSettings.val.pageReader) {
      schedulePageCalculation();
    } else {
      reader.refresh();
    }
  }, 100);
});

/**
 * Fonts and images can still change the chapter height after the position was
 * restored. Correct it when that happens - but only while the reader is sitting
 * exactly where it was put, otherwise this would yank the page from under
 * someone who has already started reading.
 */
const correctReadingPosition = () => {
  if (reader.generalSettings.val.pageReader || restoredScrollTop === null) {
    return;
  }

  const previousHeight = reader.chapterHeight;
  reader.refresh();
  if (
    reader.chapterHeight !== previousHeight &&
    Math.abs(window.scrollY - Math.max(0, restoredScrollTop)) < 4
  ) {
    calculatePages();
  }
};

const restoreReadingPosition = () => {
  const generation = chapterGeneration;
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (generation !== chapterGeneration) {
        return;
      }
      positionRestored = true;
      calculatePages();
      // A chapter that fits on one screen never scrolls, which is otherwise
      // what asks for the next chapter.
      window.continuousScroll.update();
      // Deliberately not awaited before restoring: `document.fonts.ready` does
      // not resolve until the document has finished loading, which is what this
      // is trying to avoid waiting for.
      document.fonts.ready.then(correctReadingPosition);
    }, 0),
  );
};

function cancelPendingLayoutWork() {
  cancelAnimationFrame(pageCalculationFrame);
  pageCalculationFrame = undefined;
  pendingPageRatio = undefined;
  cancelAnimationFrame(imageLoadFrame);
  imageLoadFrame = undefined;
}

/**
 * The per-chapter part of starting the reader. A fresh document runs it once
 * its markup is parsed; `reader.setChapter` runs it after swapping new markup
 * into the already loaded page.
 */
function showChapter(
  { chapter, novel, html, strings, nextChapterScreenVisible },
  { initial = false } = {},
) {
  const generation = ++chapterGeneration;
  reader.cancelEdgeSwipe?.();
  cancelPendingLayoutWork();
  restoredScrollTop = null;
  positionRestored = false;

  if (!initial) {
    // Reset everything that points into the outgoing chapter's markup before
    // it is replaced.
    window.tts?.reset();
    window.readerSearch?.reset?.();
    window.textRemover?.reset?.();

    // Appended chapters are dropped: the swapped-in chapter is the whole page.
    window.continuousScroll.collapse();
    reader.chapter = chapter;
    reader.hostSegment.chapter = chapter;
    reader.novel = novel;
    reader.strings = { ...strings };
    reader.nextChapter = undefined;
    reader.prevChapter = undefined;
    reader.chapterEndingVisible.val = false;
    reader.rawHTML = html;
    textOptions.render();
    if (typeof window.lnApplyCustomJS === 'function') {
      try {
        window.lnApplyCustomJS(reader.chapterElement, chapter);
      } catch (e) {
        console.error(e);
      }
    }
  }

  pageReader.resetForChapter(chapter.name, nextChapterScreenVisible === true);

  if (initial) {
    // Restore as soon as the chapter itself is parsed and styled. Waiting for
    // `load` means waiting for every image in the chapter, which can take
    // seconds - the reader would sit at the top of the chapter until then.
    reader.post({ type: 'reader-ready', chapterId: chapter.id });
    restoreReadingPosition();
    return;
  }

  reader.chapterVersion.val++;
  document.dispatchEvent(
    new CustomEvent('ln:chapter-change', { detail: { chapter, novel } }),
  );
  const finishSwap = () => {
    if (generation !== chapterGeneration) {
      return;
    }
    try {
      positionRestored = true;
      calculatePages();
      // A chapter that fits on one screen never scrolls, which is otherwise
      // what asks for the next chapter.
      window.continuousScroll.update();
      document.fonts.ready.then(correctReadingPosition);
      requestAnimationFrame(() => {
        if (generation === chapterGeneration) {
          reader.post({ type: 'chapter-shown', chapterId: chapter.id });
        }
      });
    } catch (e) {
      reportChapterSwapFailure(chapter.id, e);
    }
  };
  if (reader.generalSettings.val.pageReader) {
    finishSwap();
  } else {
    // Measure after VanJS flushes its chapter UI updates, still before paint.
    queueMicrotask(finishSwap);
  }
}

function reportChapterSwapFailure(chapterId, error) {
  reader.post({
    type: 'chapter-swap-failed',
    chapterId,
    error: String(error?.message ?? error),
  });
}

/** Swaps the next chapter into the loaded page instead of reloading it. */
reader.setChapter = payload => {
  try {
    showChapter(payload);
  } catch (e) {
    reportChapterSwapFailure(payload?.chapter?.id, e);
  }
};

// Replace a preview without rebuilding the reader or discarding other
// chapters. Translation can arrive after the user has scrolled past it.
reader.replaceTranslation = (chapterId, html) => {
  const segment = reader.segments.find(item => item.chapter.id === chapterId);
  if (!segment || segment.rawHTML === html) return;
  const active = segment.element === reader.chapterElement;
  if (active && window.tts?.started) {
    // The speech queue holds DOM nodes. Let it finish before replacing them.
    segment.pendingTranslation = html;
    return;
  }

  const paged = reader.generalSettings.val.pageReader;
  const scroll = window.scrollY;
  const element = segment.element;
  const before = element.getBoundingClientRect();
  const activeTop = reader.chapterElement.getBoundingClientRect().top;
  const paragraph =
    active && !paged && scroll > 0
      ? document
          .elementFromPoint?.(innerWidth / 2, innerHeight / 3)
          ?.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote')
      : null;
  const text =
    paragraph && element.contains(paragraph) && paragraph.textContent.trim();
  const top = text && paragraph.getBoundingClientRect().top;

  segment.rawHTML = html;
  reader.renderChapterHTML(segment);
  try {
    window.lnApplyCustomJS?.(element, segment.chapter);
  } catch (e) {
    console.error(e);
  }
  reader.refresh();
  if (active) {
    window.readerSearch?.invalidateCache();
    if (window.readerSearch?.query) {
      readerSearch.search(readerSearch.query, readerSearch.index);
    }
  }
  if (paged) {
    pageReader.repaginate(pageReader.page.val === 0 ? 0 : undefined);
    return;
  }

  // Prefer the paragraph under the reader's eyes. With translated-only mode
  // its visible neighbour is the anchor. Bare text falls back to a ratio.
  let offset = reader.chapterElement.getBoundingClientRect().top - activeTop;
  if (active && scroll > 0 && before.height > 0) {
    // Repeated lines have no unique anchor. Keep relative progress instead
    // of jumping to the first occurrence, which may be many pages away.
    const matches = text
      ? Array.from(element.querySelectorAll('.original-text')).filter(
          node => node.textContent.trim() === text,
        )
      : [];
    let anchor = matches.length === 1 ? matches[0] : null;
    if (anchor && !anchor.getClientRects().length) {
      anchor = anchor.nextElementSibling;
    }
    const after = element.getBoundingClientRect();
    offset =
      anchor && anchor.getClientRects().length
        ? anchor.getBoundingClientRect().top - top
        : after.top - before.top * (after.height / before.height);
  }
  if (offset && positionRestored) {
    window.scrollTo({ top: Math.max(0, scroll + offset), behavior: 'instant' });
  }
  window.dispatchEvent(new Event('reader-position-restored'));
  window.continuousScroll.update();
};

const showInitialChapter = () =>
  showChapter(
    {
      chapter: reader.chapter,
      nextChapterScreenVisible: pageReader.chapterEndingVisible.val,
    },
    { initial: true },
  );

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', showInitialChapter, {
    once: true,
  });
} else {
  showInitialChapter();
}

window.addEventListener('load', () => {
  if (!positionRestored) {
    restoreReadingPosition();
    return;
  }

  if (reader.generalSettings.val.pageReader) {
    schedulePageCalculation();
  } else {
    correctReadingPosition();
  }
});

// click handler
(function () {
  const detectTapPosition = (x, y, horizontal) => {
    if (horizontal) {
      if (x < 0.33) {
        return 'left';
      }
      if (x > 0.66) {
        return 'right';
      }
    } else {
      if (y < 0.33) {
        return 'top';
      }
      if (y > 0.66) {
        return 'bottom';
      }
    }
    return 'center';
  };
  let lastLinkTap = -Infinity;
  document.onclick = e => {
    // A link opens its target (in the app for novel links), so the tap must not
    // also toggle the reader controls or turn the page.
    const link = e.target.closest('a[href]');
    if (link) {
      if (e.defaultPrevented) return;
      // A footnote or another link inside this document only scrolls the page.
      const inPage = link.href.split('#')[0] === location.href.split('#')[0];
      if (inPage) return;
      // While the app opens the first tap, a second tap would open it again.
      if (Date.now() - lastLinkTap < 1000) {
        e.preventDefault();
        return;
      }
      lastLinkTap = Date.now();
      // The WebView waits only 250 ms for the app to answer a load request and
      // then loads the page. A busy app misses that, so a web link goes to the
      // app as a message.
      if (/^https?:/i.test(link.href)) {
        e.preventDefault();
        reader.post({
          type: 'link',
          data: { url: link.href, target: link.target },
        });
      }
      return;
    }
    if (Date.now() < pageReader.ignoreClickUntil) {
      return;
    }
    const { clientX, clientY } = e;
    const { x, y } = {
      x: clientX / reader.layoutWidth,
      y: clientY / reader.layoutHeight,
    };

    if (reader.generalSettings.val.pageReader) {
      const position = detectTapPosition(x, y, true);
      if (position === 'left') {
        pageReader.movePage(pageReader.page.val - 1);
        return;
      }
      if (position === 'right') {
        pageReader.movePage(pageReader.page.val + 1);
        return;
      }
    } else {
      if (reader.generalSettings.val.tapToScroll) {
        const position = detectTapPosition(x, y, false);
        if (position === 'top') {
          window.scrollBy({
            top: -reader.layoutHeight * 0.75,
            behavior: reader.scrollBehavior(),
          });
          return;
        }
        if (position === 'bottom') {
          window.scrollBy({
            top: reader.layoutHeight * 0.75,
            behavior: reader.scrollBehavior(),
          });
          return;
        }
      }
    }
    reader.post({ type: 'hide' });
  };
})();

// swipe handler
(function () {
  this.initialX = null;
  this.initialY = null;
  let pull;
  let preview;
  let lockedUntil = 0;
  const swipeMode = () => {
    const settings = reader.generalSettings.val;
    return (
      settings.swipeChapterAtEdge &&
      !settings.infiniteScroll &&
      !settings.pageReader
    );
  };
  const atBottom = () =>
    window.scrollY + window.innerHeight >=
    Math.max(
      reader.chapterHeight,
      (document.scrollingElement || document.documentElement).scrollHeight,
    ) -
      2;
  const cancelPull = () => {
    pull = undefined;
    preview?.remove();
    preview = undefined;
  };
  reader.cancelEdgeSwipe = cancelPull;
  const startPull = e => {
    cancelPull();
    if (
      !swipeMode() ||
      Date.now() < lockedUntil ||
      e.touches.length !== 1 ||
      !reader.selection.isCollapsed ||
      window.visualViewport?.scale > 1 ||
      e.target.closest(
        'a, button, input, textarea, select, img, video, audio, [contenteditable], #TTS-Controller, [id^="scrollbar"], #text-selection-ui',
      )
    )
      return;
    const prev = window.scrollY <= 2 && reader.prevChapter;
    const next = atBottom() && reader.nextChapter;
    if (!prev && !next) return;
    // A scroll that merely reaches the edge cannot turn the chapter.
    const touch = e.touches[0];
    pull = {
      prev,
      next,
      generation: chapterGeneration,
      x: touch.screenX,
      y: touch.screenY,
      threshold: Math.max(72, Math.min(116, window.innerHeight * 0.12)),
    };
  };
  const updatePull = (e, touch) => {
    if (!pull) return;
    const dx = Math.abs(touch.screenX - pull.x);
    const dy = touch.screenY - pull.y;
    if (Math.max(Math.abs(dy), dx) < 8 && !preview) return;
    const next = dy < 0;
    const target = next ? pull.next : pull.prev;
    if (
      !swipeMode() ||
      !reader.selection.isCollapsed ||
      pull.generation !== chapterGeneration ||
      !target ||
      Math.abs(dy) < Math.max(8, dx * 2) ||
      (next ? !atBottom() : window.scrollY > 2) ||
      (next ? reader.nextChapter : reader.prevChapter)?.id !== target.id ||
      (pull.direction && pull.direction !== (next ? 'next' : 'prev'))
    )
      return cancelPull();
    if (e.cancelable) e.preventDefault();
    pull.direction = next ? 'next' : 'prev';
    pull.ready = Math.abs(dy) >= pull.threshold;
    if (!preview) {
      preview = document.createElement('div');
      preview.className = 'chapter-swipe-preview ' + pull.direction;
      const title = document.createElement('strong');
      title.dir = 'auto';
      title.textContent = target.name;
      preview.append(
        document.createElement('span'),
        title,
        document.createElement('div'),
      );
      document.body.append(preview);
    }
    preview.firstChild.textContent = pull.ready
      ? reader.strings.releaseChapter
      : next
        ? reader.strings.swipeNext
        : reader.strings.swipePrevious;
    preview.lastChild.style.transform =
      'scaleX(' + Math.min(1, Math.abs(dy) / pull.threshold) + ')';
  };
  const movePull = e => {
    if (e.touches.length !== 1) return cancelPull();
    updatePull(e, e.touches[0]);
  };
  const endPull = e => {
    if (preview && !e.touches.length) {
      updatePull(e, e.changedTouches[0]);
      if (pull?.ready) {
        lockedUntil = Date.now() + 650;
        pageReader.ignoreClickUntil = lockedUntil;
        reader.post({
          type: pull.direction,
          chapterId: reader.chapter.id,
          targetId: (pull.direction === 'next' ? pull.next : pull.prev).id,
        });
      }
    }
    cancelPull();
  };
  // Listen on the body so a pull can also start in the footer or on a short
  // chapter. Only intercept vertical motion while an edge pull is possible.
  van.derive(() => {
    cancelPull();
    const method = swipeMode() ? 'addEventListener' : 'removeEventListener';
    document.body[method]('touchstart', startPull, { passive: true });
    document.body[method]('touchmove', movePull, { passive: false });
    document.body[method]('touchend', endPull);
    document.body[method]('touchcancel', cancelPull);
  });
  window.addEventListener('blur', cancelPull);

  const onTouchStart = e => {
    if (e.touches?.length > 1) {
      this.initialX = null;
      return;
    }
    this.initialX = e.changedTouches[0].screenX;
    this.initialY = e.changedTouches[0].screenY;
  };

  const onTouchMove = e => {
    if (
      reader.generalSettings.val.pageReader &&
      !reader.generalSettings.val.pageReaderDisableAnimation
    ) {
      const diffX =
        (e.changedTouches[0].screenX - this.initialX) / reader.layoutWidth;
      reader.chapterElement.style.transition = 'unset';
      reader.chapterElement.style.transform =
        'translateX(-' + (pageReader.page.val - diffX) * 100 + '%)';
    }
  };

  const onTouchEnd = e => {
    if (this.initialX === null) return;
    const diffX = e.changedTouches[0].screenX - this.initialX;
    const diffY = e.changedTouches[0].screenY - this.initialY;
    if (reader.generalSettings.val.pageReader) {
      if (Math.abs(diffX) > 8 || Math.abs(diffY) > 8) {
        pageReader.ignoreClickUntil = Date.now() + 400;
      }
      reader.chapterElement.style.removeProperty('transition');
      const diffXPercentage = diffX / reader.layoutWidth;
      if (diffXPercentage < -0.3) {
        pageReader.movePage(pageReader.page.val + 1);
      } else if (diffXPercentage > 0.3) {
        pageReader.movePage(pageReader.page.val - 1);
      } else {
        pageReader.movePage(pageReader.page.val);
      }
      return;
    }
    if (
      e.target.id?.startsWith('scrollbar') ||
      e.target.id === 'Image-Modal-img'
    ) {
      return;
    }
    if (
      !swipeMode() &&
      diffY > 80 &&
      Math.abs(diffY) > Math.abs(diffX) * 2 &&
      window.scrollY <= 0
    ) {
      e.preventDefault();
      reader.post({ type: 'refresh' });
      return;
    }
    if (
      reader.generalSettings.val.swipeGestures &&
      Math.abs(diffX) > Math.abs(diffY) * 2 &&
      Math.abs(diffX) > Math.min(120, reader.layoutWidth * 0.25)
    ) {
      if (diffX < 0 && this.initialX >= window.innerWidth / 2) {
        e.preventDefault();
        reader.post({ type: 'next' });
      } else if (diffX > 0 && this.initialX <= window.innerWidth / 2) {
        e.preventDefault();
        reader.post({ type: 'prev' });
      }
    }
  };

  reader.attachChapterGestures = element => {
    element.addEventListener('touchstart', onTouchStart);
    element.addEventListener('touchmove', onTouchMove);
    element.addEventListener('touchend', onTouchEnd);
  };
  reader.attachChapterGestures(reader.chapterElement);
})();

// text options
var textOptions = (function () {
  const transformHTML = (rawHTML, settings) => {
    let html = rawHTML;
    if (settings.bionicReading) {
      html = textVide.textVide(rawHTML);
    }

    if (
      settings.removeExtraParagraphSpacing &&
      /<br>|(?:&nbsp;\s*|[\u200b]\s*)+<\/?p[> ]/.test(html)
    ) {
      //the AND above↑ verifies if the targeted elements exist in the first place.
      html = html
        .replace(/(?:&nbsp;\s*|[\u200b]\s*)+(?=<\/?p[> ])/g, '')
        .replace(/<br>\s*<br>\s*(?:<br>\s*)+/g, '<br><br>') //force max 2 consecutive <br>, chaining regex
        .replace(
          /<br>\s*<br>[^]+/,
          _ =>
            `${
              /\/p>/.test(_)
                ? _.replace(
                    /<br>\s*<br>(?:(?=\s*<\/?p[> ])|(?<=<\/?p(?: [^>]+)?>\s*<br>\s*<br>))\s*/g,
                    '',
                  )
                : _
            }`,
        ) //if p found, delete all double br near p
        .replace(
          /<br>(?:(?=\s*<\/?p[> ])|(?<=<\/?p(?: [^>]+)?>\s*(?:<[^>]+>\s*)*<br>))\s*/g,
          '',
        );
    }
    return html;
  };

  /**
   * Writes a chapter's transformed markup into its element. `appliedHTML` is
   * what the element currently holds: the document is delivered with the
   * untransformed chapter already parsed, so writing the same markup back
   * would re-parse and re-layout the whole chapter (and restart image loads)
   * for nothing - which is exactly what happens when neither transform is on.
   */
  reader.renderChapterHTML = (
    segment,
    settings = reader.generalSettings.val,
  ) => {
    const html = transformHTML(segment.rawHTML, settings);
    if (html === segment.appliedHTML) {
      return false;
    }
    segment.element.innerHTML = html;
    reader.applyTranslationLanguage(segment.element);
    segment.appliedHTML = html;
    return true;
  };

  reader.segments[0].appliedHTML = reader.segments[0].rawHTML;

  van.derive(() => {
    const settings = reader.generalSettings.val;
    let changed = false;
    for (const segment of reader.segments) {
      changed = reader.renderChapterHTML(segment, settings) || changed;
    }
    if (!changed) {
      return;
    }

    reader.refresh();
    schedulePageCalculation();

    // Replacing the markup dropped the highlights, so restore the search.
    const searchQuery = window.readerSearch?.query;
    const searchIndex = window.readerSearch?.index;
    if (searchQuery) {
      window.readerSearch.search(searchQuery, searchIndex);
    }
  });

  return {
    /** Renders a newly swapped-in chapter with the current text options. */
    render: () => {
      const host = reader.hostSegment;
      host.appliedHTML = undefined;
      reader.renderChapterHTML(host);
    },
  };
})();
