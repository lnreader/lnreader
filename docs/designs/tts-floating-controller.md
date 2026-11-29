# TTS Floating Controller: Remembered Position and Auto-Fade

*   **Author:** Gabriel Vasconcelos
*   **Status:** Approved
*   **Date:** 2026-11-29

--------------------------------------------------------------------------------

## Overview

The chapter reader has a floating text-to-speech (TTS) controller: a small
bubble that expands into play/pause, previous/next paragraph, and sleep-timer
buttons. Users can drag it anywhere on the screen so it does not cover the
text they are reading. The controller is plain HTML inside the reader WebView
(`TTSController` in `assets/reader/js/index.js`, styled by
`assets/reader/css/tts.css`).

This design adds two opt-in behaviors, both off by default and configured in a
new "Floating button settings" dialog opened from the TTS tab of the reader
bottom sheet:

1.  **Remember position:** the controller stays where the user dragged it for
    the whole reading session, including when the reader page is rebuilt
    between chapters.
2.  **Fade while reading aloud:** while TTS is playing, the collapsed
    controller fades to a chosen opacity after a chosen delay, so it covers
    less of the text during long listening sessions.

It also fixes two existing defects that both behaviors depend on: reader
settings changes erasing the controller's dragged position, and the controller
ending up off-screen after the screen size changes.

## The Problem

**The controller loses its position.** The dragged position is stored only as
inline `left`/`top` styles on the controller element. Three things reset it:

*   **Page reloads.** Most chapter changes swap the new chapter into the page
    that is already loaded (`reader.setChapter`), and the controller survives.
    But the page is thrown away and rebuilt, putting the controller back in its
    default corner, whenever `shouldReloadShell`
    (`src/screens/reader/utils/readerShell.ts`) returns true:
    *   the source plugin ships its own `custom.js`, which reloads the page on
        **every** chapter;
    *   the reader moves between a downloaded and an online chapter;
    *   the theme, reading direction, or custom CSS/JS changes;
    *   a chapter swap fails or takes longer than 5 seconds.

    For users of plugins with a custom script, the controller resets on every
    chapter, so they have to drag it out of the way again each time.
*   **Settings changes.** The controller's VanJS `style` binding
    (`assets/reader/js/index.js:581-584`) rewrites its whole inline style
    whenever React Native sends new general settings, for example when
    battery/time is toggled. That erases the dragged position without a reload.
*   **Screen size changes.** Nothing moves the controller back inside the
    screen when the viewport changes (rotation, split screen, system bars
    showing or hiding). A position that was valid in portrait can be partly
    off-screen in landscape.

**The controller covers text while listening.** During TTS playback the user
mostly listens and follows the highlighted paragraph. The controller rests at
78% opacity over the text the whole time. There is no way to make it less
intrusive without hiding TTS controls entirely.

**Who is affected:** readers who use TTS, especially for long sessions with
auto page advance, and readers whose sources reload the page on every chapter.

## Goals

*   With **Remember position** on, the controller appears at the user's last
    dragged position after any page reload during the same reader session:
    plugin-script reloads, downloaded/online switches, theme or custom CSS/JS
    changes, and slow or failed swaps.
*   The controller goes back to its CSS default position when the user opens a
    chapter from any menu (novel screen, chapter list, in-reader chapter
    drawer, history, continue reading), restarts the app, or is in an
    orientation that has no saved position.
*   One position is saved per orientation (portrait and landscape). Rotating
    away and back restores that orientation's position.
*   With **Fade while reading aloud** on, while TTS is playing and the
    controller is collapsed, it fades to the chosen opacity (20%–70%, default
    30%) after the chosen delay (1–10 seconds, default 3).
*   A faded controller returns to 100% opacity when touched or activated by
    TalkBack. It stays at 100% while expanded, while paused, and after TTS
    stops (idle, completed, error, sleep timer). It stays faded through the
    brief `loading` state during TTS auto-advance.
*   Changing any reader setting no longer erases the controller's position or
    fade state.
*   The controller is always kept inside the visible screen after a restore or
    a viewport resize, whether or not the new settings are on.
*   When the app's **Reduce animations** or **E-paper** setting is on, the fade
    happens without an animated transition.
*   All new options are off by default. With both off, the controller looks and
    behaves as it does today (78% resting opacity, position kept on swaps, lost
    on reloads), except for the two defect fixes above.

## Non-Goals

*   Tapping the reader screen to bring back the controller. A single tap
    already toggles the reader app bar and menu.
*   Hiding the controller completely. The faded opacity has a 20% minimum.
*   Saving the position across app restarts, per novel, or to persistent
    storage.
*   Remembering whether the controller was expanded or collapsed. It always
    comes back collapsed after a reload.
*   Changing the default resting opacity (78%) for users with fade off.
*   Turning off page-turn or scroll animations for Reduce animations / E-paper
    users. Only the controller's fade transition is affected.
*   Converting existing hardcoded TTSTab labels or the controller's
    aria-labels to translated strings.
*   Editing generated files under `android/` or translated locale files.

## Open Questions

*   None. Settings location was resolved in the Technical Plan (flat keys in
    `ChapterReaderSettings.tts`).

## Critical User Journeys (CUJs)

### CUJ 1: Position survives a plugin-script reload

*   **Given**: Remember position is on, TTS is enabled, and the user is reading
    a novel from a plugin that ships its own `custom.js`.
*   **When**: The user drags the controller to the lower-left corner, then taps
    "next chapter" (or TTS auto-advances).
*   **Then**: The page reloads and the controller is drawn directly in the
    lower-left corner on first paint, with no visible jump from the default
    corner.

### CUJ 2: Menu navigation resets the position

*   **Given**: Remember position is on and the controller was dragged away from
    its default corner.
*   **When**: The user opens the in-reader chapter drawer and picks a chapter
    (or leaves the reader and opens a chapter from the chapter list).
*   **Then**: The controller appears in its CSS default position.

### CUJ 3: Rotation restores the matching position

*   **Given**: Remember position is on. The user dragged the controller in
    portrait, rotated to landscape, and dragged it somewhere else.
*   **When**: The user rotates back to portrait and moves to the next chapter.
*   **Then**: The controller is at the portrait position. If no landscape
    position had been saved, rotating to landscape would show the default
    position.

### CUJ 4: Fade during playback

*   **Given**: Fade while reading aloud is on with a 3-second delay and 30%
    opacity, and the controller is collapsed.
*   **When**: The user starts TTS.
*   **Then**: After 3 seconds of playback the controller fades to 30%. When TTS
    auto-advances to the next chapter it stays at 30%. When the user taps it,
    it returns to 100% and expands. When they collapse it while TTS is still
    playing, it fades again after 3 seconds. When they pause, it returns to
    100% and stays there until playback resumes.

### CUJ 5: Settings change keeps position and fade

*   **Given**: The controller is dragged away from its default corner and is
    faded during playback.
*   **When**: The user opens the reader bottom sheet and toggles battery/time.
*   **Then**: The controller stays where it was and stays faded.

### CUJ 6: Reduce animations

*   **Given**: Fade is on and the app's Reduce animations (or E-paper) setting
    is on.
*   **When**: The fade delay passes during playback.
*   **Then**: The controller switches to the faded opacity at once, with no
    animated transition.

### CUJ 7: Defaults unchanged

*   **Given**: A user upgrades and never opens the new dialog.
*   **When**: They use TTS as before.
*   **Then**: The controller rests at 78% opacity, never fades, and resets to
    the default position on page reloads as today. It no longer jumps when
    settings change or ends up off-screen after a resize.

## Technical Plan (Architecture)

### Where the code lives

The reader page is built from `assets/reader/js/*.js` and
`assets/reader/css/*.css`. At prebuild, `plugins/withReaderAssets.js` copies
these into `android/app/src/main/assets/`, which is gitignored. All page
changes go in `assets/reader/`. The jsdom tests
(`src/screens/reader/utils/__tests__/readerCore.test.ts`) load these source
files directly.

The work splits into five parts:

| Part | Side | Purpose |
| :--- | :--- | :--- |
| 1. Settings keys | React Native | Four new flat optional keys in `ChapterReaderSettings.tts`. |
| 2. Position memory | React Native + page | Save the dragged position per orientation in a `WebViewReader` ref; hand it to each new page. |
| 3. Controller state fix | Page | Stop the VanJS bindings from erasing position and fade state; clamp on resize. |
| 4. Auto-fade | Page | Timer and state machine that fades the collapsed controller during playback. |
| 5. Settings dialog | React Native | "Floating button settings" row in TTSTab and a new dialog component. |

### Data flow

```text
 React Native (WebViewReader.tsx)                     Reader page (WebView)
 ───────────────────────────────                      ─────────────────────

 MMKV chapter reader settings ──┐
   tts.rememberControllerPosition│  createShell() → ReaderShell fields:
   tts.controllerAutoFade        │    controllerPositions, controllerStartFaded,
   tts.controllerFadeDelaySec    │    reduceControllerMotion
   tts.controllerFadeOpacity     │         │ source memo (new page only)
                                 │         ▼                ┌──────────────────┐
                                 │  initialReaderConfig ──▶ │ reader            │
                                 │   + <html class=         │  .readerSettings  │
                                 │      "tts-reduce-motion">│  (van.state)      │
                                 └──readerSettings.val= ──▶ │  (on change)      │
                                                            │                   │
 controllerPositionRef  ◀──── post 'tts-controller-moved' ── TTSController     │
 { portrait?, landscape? }      {left, top, orientation}    │  drag end         │
 (lives while WebViewReader  ── reader.setControllerPositions() ─▶              │
  is mounted)                                               │  fade state       │
                                                            │  machine ◀── tts. │
 TTS session state ── window.tts.setPlaybackState() ──────▶ │  setPlaybackState │
                                                            └──────────────────┘
```

### Part 1: Settings keys

Add four optional fields to the `tts` object of `ChapterReaderSettings`
(`src/hooks/persisted/useSettings.ts`):

| Key | Type | Default | Range |
| :--- | :--- | :--- | :--- |
| `rememberControllerPosition` | boolean | `false` | — |
| `controllerAutoFade` | boolean | `false` | — |
| `controllerFadeDelaySec` | number | `3` | 1–10, step 1 |
| `controllerFadeOpacity` | number (fraction) | `0.3` | 0.2–0.7, step 0.05 (shown as %) |

*   Defaults are added to `initialChapterReaderSettings.tts` and to the `tts`
    merge in `useChapterReaderSettings`.
*   `WebViewReader` pushes the raw stored object to the page in several places,
    so an upgraded user's page sees `undefined` for the new keys. Every read in
    the page goes through one helper, `controllerSettings()`, in
    `assets/reader/js/index.js` that applies the defaults and clamps numbers
    into range. This covers missing, old, or corrupted values in one place.
*   No migration is needed. Older builds that write `tts` with `{...tts, x}`
    keep unknown keys.
*   `areTTSSettingsEqual` and `toNativeTtsSettings` (`WebViewReader.tsx:91-114`)
    are not changed, so the new keys never re-sync the native TTS engine. A
    one-line comment there records why they are left out.
*   The dialog sliders write on `onSlidingComplete`, as the rate and pitch
    sliders already do, because each write re-sends the full reader settings
    and re-runs page measurement (`core.js:145`).

### Part 2: Position memory

**What is stored.** `WebViewReader` holds
`controllerPositionRef: { portrait?: SavedPosition; landscape?: SavedPosition }`,
where `SavedPosition = { left, top }` in CSS pixels. The ref is created when `WebViewReader` mounts and discarded when it
unmounts. It is never written to MMKV.

**Why a ref in `WebViewReader` gives the "menu resets" rule.** Every menu path
mounts a new Chapter screen (novel screen, chapter list, history, library
continue reading, jump-to-chapter, widget). The in-reader chapter drawer calls
`setLoading(true)` (`ChapterDrawer/index.tsx:183`), and `ReaderScreen.tsx:300-311`
replaces `WebViewReader` with the loading screen while loading, so it
unmounts. Refetch and the error screen unmount it too. Sequential navigation
(footer buttons, swipe, chapter-end buttons, TTS auto-advance, infinite
scroll) never sets `loading`, so `WebViewReader` stays mounted and the ref
survives every page reload in between. The rule therefore depends on the
drawer continuing to set `loading`. A test pins this (see Detailed
Implementation).

**Saving (page → React Native).** The two drag-end handlers in
`TTSController` (`endDrag` for the expanded drag handle, `endBubbleDrag` for
the collapsed bubble) post a new message when, and only when, the controller
actually moved:

```text
reader.post({
  type: 'tts-controller-moved',
  data: { left, top,
          orientation: innerWidth > innerHeight ? 'landscape' : 'portrait' }
})
```

The automatic clamp that runs on expand/collapse (`clampControllerToViewport`)
does not post. Saving after that clamp would make the position drift a few
pixels with every expand and collapse.

The new `onMessage` case in `WebViewReader` validates the payload (`left`
and `top` finite and >= 0, orientation `'portrait'` or `'landscape'`) and stores it under its orientation, **only when**
`tts.rememberControllerPosition` is on. When the user turns the setting off,
the ref is cleared, so turning it back on later starts from the default.

**Restoring (React Native → page).** When `WebViewReader` builds a new page,
the swap/reload effect copies the whole ref (`{ portrait, landscape }`, or
`null` when the setting is off) and passes it to `createShell`, which stores
it in a `ReaderShell.controllerPositions` field. The
`source` memo writes it into `initialReaderConfig.controllerPositions`. The
page decides which orientation it is in from its own
`innerWidth > innerHeight` and picks the matching entry. This avoids the RN `useDeviceOrientation` hook, which returns the
misspelled `'potrait'` (`src/hooks/common/useDeviceOrientation.ts:9`).

*   The value is stored on the shell by `createShell`, which runs in two
    places: the `useState` initializer for the first page (during render,
    `WebViewReader.tsx:573`) and the swap/reload effect for later pages.
    `createShell` reads no refs. It takes the ref-derived values as an
    `extras` argument. The effect computes `extras` from the refs (allowed
    in an effect) before calling it. The initializer passes no extras, so
    the defaults `controllerPositions: null` and
    `controllerStartFaded: false` apply. That is correct on mount, because
    the ref is empty and no auto-advance is in flight. This keeps
    `react-hooks/refs` satisfied. The page HTML is built from the shell, so the controller is drawn
    in place on first paint, with no jump from the default corner.
*   It is **not** part of `buildShellKey`, so saving a position never causes a
    reload.
*   The page keeps its own copy of both positions, seeded from
    `initialReaderConfig.controllerPositions` when the controller is created.
    While the page stays open, React Native sends the updated ref after each
    save (`reader.setControllerPositions(...)`). So a rotation inside one
    page, including right after a reload, can restore the other
    orientation's saved position.
*   If there is no entry for the current orientation, the controller is at
    its CSS default, both on page load and after a rotation.

### Part 3: Controller state fix and resize clamp

**The defect.** `TTSController`'s `style` binding
(`assets/reader/js/index.js:581-584`) returns a whole style string derived
from `reader.generalSettings.val`. VanJS assigns it to the element, replacing
the inline `left`/`top`/`right`/`bottom` set by dragging
(`index.js:397-400`). The `class` binding (`index.js:574-580`) likewise
overwrites any class added by hand, such as `active` during a drag.

**The fix.** Move controller layout and visual state into VanJS state that
the bindings themselves read, so a re-render writes the same values back
instead of erasing them:

*   `position = van.state(null | { left, top })`. The drag code updates this
    state instead of writing `style.left`/`style.top` directly. The `style`
    binding includes `left`/`top` (and `right: auto; bottom: auto`) when
    `position.val` is set.
*   `dragging`, `faded` and `positioning` (all `van.state(false)`) join
    `collapsed` in the `class` binding. The binding produces exactly:
    `hidden`, `collapsed`, `active` (dragging), `faded`, `auto-fade`
    (`controllerSettings().autoFade`) and `tts-positioning` (positioning).
    No code adds controller classes with `classList`.
*   Opacity values and transitions are declared in CSS. JS only toggles
    classes and sets the custom property `--tts-controller-faded-opacity`
    through the `style` binding, from `controllerSettings()`.

During a drag, the move handler still has to update the position on every
`touchmove`. Writing `position.val` there re-runs only the controller's own
bindings, which is the same amount of DOM work as the current direct style
writes.

**Resize clamp.** A controller-owned `resize` listener (debounced to one
animation frame) runs for every user, whether or not the new settings are on.
It does not reuse the existing listener at `core.js:1144-1153`, which is a
100 ms-debounced page-layout refresh and lives in a different module:

1.  If remember position is on and the orientation changed: set
    `position.val` to the saved position for the new orientation, or to
    `null` (CSS default) if there is none.
2.  Otherwise, if `position.val` is set, clamp it into the new viewport (8 px
    margin, as `clampControllerToViewport` already uses).
3.  If `position.val` is null (default CSS position), do nothing.

A restored position is always clamped as well, since the saved viewport may
differ slightly from the current one (system bars, split screen).

**How the clamp measures.** When `position.val` is set, the clamp computes
from `position.val` plus the element's `offsetWidth`/`offsetHeight`, not
from `getBoundingClientRect()`. VanJS applies binding updates in a microtask
(`van.js`), so right after `position.val` changes the box still shows the
old place. It uses `getBoundingClientRect()` only when `position.val` is
null. `controllerElement` is set once, from the element `div(...)` returns
when the controller is created, so the clamp never runs against `null`.

### Part 4: Auto-fade

The whole fade lives in the page. React Native only supplies the settings and
the existing playback state.

**Playback state.** `tts.playbackState` (`core.js:495`) is a plain field set
by `tts.setPlaybackState`. `setPlaybackState` will also write a new
`tts.playbackStateVan = van.state('idle')` so the controller can react to it.
`tts.reset()` is called from several places: `setPlaybackState` on
`idle`/`error` (`core.js:506`), `tts.stop()` (`:449`), `tts.complete()`
(`:547`), continuous-scroll activation (`:893`), and `showChapter` on every
chapter swap (`:1221`). `reset()` never touches `playbackStateVan`. Only
`setPlaybackState` writes it, so it becomes `'idle'` only when React Native
reports that playback stopped. The swap call leaves it alone, because during TTS auto-advance React Native is still in
`loading` (`WebViewReader.tsx:343-349`) and will send `playing` once the new
chapter starts. This keeps the controller faded across an auto-advance swap.

**One derived condition:**

```text
eligible = controllerSettings().autoFade
           && reader.generalSettings.val.TTSEnable
           && collapsed.val
           && !dragging.val
           && tts.playbackStateVan.val in { 'playing', 'loading' }
           && wasPlayingBeforeLoading.val
```

`wasPlayingBeforeLoading = van.state(false)` lives in `TTSController`. It
keeps the user's first `loading` (tapping play before any audio) from
counting. Only a `loading` that follows `playing` (TTS auto-advance) keeps
the controller faded:

| `playbackStateVan` becomes | `wasPlayingBeforeLoading` |
| :--- | :--- |
| `playing` | true |
| `loading` | unchanged |
| `paused`, `idle`, `error`, `completed` | false |
| (chapter-swap `reset()`) | unchanged |

The machine keeps the previous value of `eligible`. Only a false→true change
starts COUNTING, and only a true→false change returns to VISIBLE. On the
first run, the previous value is set to the current one, so the first run is
never treated as a change.

**Staying faded across a page reload during auto-advance.** When the
auto-advance lands on a chapter that needs a full page reload (for example a
plugin with `custom.js`, which reloads on every chapter), the new page would
start with `faded = false` and `playbackStateVan = 'idle'`, showing the
controller at 1.0 for the delay again. To keep it faded, the swap/reload
effect computes `controllerStartFaded` and passes it to `createShell`, which
stores it in a `ReaderShell.controllerStartFaded` field. The `source` memo
writes it into `initialReaderConfig`:

```text
controllerStartFaded = storedReaderSettings.tts?.controllerAutoFade === true  // readReaderSettings(), in the effect
                       && ttsTransitionInFlightRef.current                   // auto-advance in flight
```

`ttsTransitionInFlightRef` is set at `WebViewReader.tsx:353` when the
auto-advance starts and cleared only in the `finally` after the new queue
loads (`:415-417`) or by `cancelTtsTransition`, so it is still true when
`createShell` runs for the reload. `ttsChapterTransitionRef` cannot be used:
the effect at `WebViewReader.tsx:449-458` clears it as soon as `chapter.id`
changes, before the shell is rebuilt.

When `controllerStartFaded` is true, the new page starts with
`faded = true`, `playbackStateVan = 'loading'`, and
`wasPlayingBeforeLoading = true`. The first derive run sees `eligible` true
and, by the rule above, does not treat it as a change, so the controller
starts in FADED with no timer and stays faded when `playing` arrives. Like
the position, this value is not part of `buildShellKey`.

Creation order matters for this. Set the initial `faded`,
`wasPlayingBeforeLoading`, and `playbackStateVan` values before any of the
three fade `van.derive`s is created (the `eligible` derive, the change
watcher, and the `playbackStateVan` watcher). On the first run, if `eligible` is false (for
example, fade was turned off during the reload), set `faded.val = false`, so
a start-faded page can never stay faded with nothing to clear it.

Edge case: if the user had tapped the controller to full opacity just before
the auto-advance, the reloaded page still starts faded. The reload always
brings the controller back collapsed, and a collapsed controller during
playback fades anyway, so this only skips the delay once.

**State machine:**

```text
             eligible becomes true
  VISIBLE ─────────────────────────▶ COUNTING ──(delay elapsed)──▶ FADED
     ▲                                  │                            │
     │      eligible becomes false      │                            │
     ├──────────────────────────────────┘                            │
     │      eligible becomes false, or touch/click on controller     │
     └───────────────────────────────────────────────────────────────┘
             (touch/click while still eligible → VISIBLE, then
              COUNTING again from zero)
```

*   **VISIBLE** means opacity 1.0 when auto-fade is on. With auto-fade off, the
    controller is never in COUNTING/FADED and keeps today's 0.78 resting look.
*   **FADED** applies the `faded` class:
    `opacity: var(--tts-controller-faded-opacity)`. The four class rules have
    equal specificity, so declaration order decides among them:
    `.auto-fade`, then `.faded`, then `.active`, then `.tts-positioning`.
    Dragging always shows 1.0. The reduce-motion rule
    (`html.tts-reduce-motion #TTS-Controller`) wins by higher specificity.
*   The timer is a single `setTimeout`, cleared on every transition out of
    COUNTING. `reset()` does not touch it. Clearing it on the chapter-swap
    `reset()` would stop the fade across auto-advance, because `eligible`
    stays true and nothing would restart the timer.

**Touch and TalkBack.** Two capture-phase listeners on the controller root,
`touchstart` and `click`, both registered with
`addEventListener(type, fn, { capture: true })`, move FADED/COUNTING →
VISIBLE and restart the count if still eligible. They are not VanJS props,
because the root already has its own `onclick` (`index.js:585`). Capture is
needed for both, because the child handlers call `stopPropagation`
(`stopEvent` at `index.js:380-383`, `toggleCollapsed`, `runCommand`). The `click` listener covers TalkBack,
whose double-tap sends only `click`. The listener does not stop the event, so
the tap still does its normal job. On the collapsed bubble that job is
"expand", which already happens (`endBubbleDrag` → `setCollapsed(false)`). The
existing 500 ms `lastBubbleTouchEnd` guard is kept.

The fade changes `opacity` only. It never uses `visibility`, `display`, or
`pointer-events: none`, so the control stays in the accessibility tree and
keeps its full tap area.

**Reduce animations / E-paper.** The page's `html.no-animation` class
(`assets/reader/css/index.css:7-14`) already turns off every transition, but
it is set only from `pageReaderDisableAnimation`. The app-wide
`reduceAppAnimations` and `ePaperOptimizations` (from `useAppSettings()`)
never reach the page. `WebViewReader` reads them from `useAppSettings()`
(imported from `@hooks/persisted`, called above the
`useState(() => createShell(...))` line). `createShell` reads
`reduceAppAnimations || ePaperOptimizations` from its render closure, the
same way it already reads `theme`, `customJS`, and `plugin`, and stores it in
`ReaderShell.reduceControllerMotion`. So the first page already has the right
value, with no ref. The `source` memo adds a `tts-reduce-motion` class to the `<html>` element
next to `no-animation`. The memo's deps stay `[shell]`, so toggling the
setting never reloads the page. While a page is open, an effect injects a
`classList.toggle` when the value changes. Scripts injected before the page
loads are dropped (`WebViewReader.tsx:583`), so the same toggle is applied
again in `onLoadEnd`, from a ref that the effect keeps current. A change made
during a reload is therefore not lost. It is sent only as a class, not
as an `initialReaderConfig` field. `tts.css` sets `transition: none` on
`#TTS-Controller` under `html.tts-reduce-motion`. `no-animation` itself is not
reused, because it would also turn off page-turn and scroll animations.

### Part 5: Settings dialog

*   **TTSTab row.** Below the existing TTS options, shown only when
    `TTSEnable` is on: a list row titled "Floating button settings" with a
    one-line summary of what is on (for example "Remember position · Fade to
    30% after 3 s", or "Off") and a chevron. Tapping it opens the dialog.
*   **Dialog.** New component `TtsControllerSettingsDialog` in
    `src/screens/reader/components/ReaderBottomSheet/`, built from the shared
    `Dialog`, `SwitchItem`, and `Slider` components:
    *   "Remember position between chapters" switch, with the description
        "Kept while you move between chapters in the reader. Resets when you
        open a chapter from a list or restart the app."
    *   "Fade while reading aloud" switch, with the description "Fades the
        collapsed button while text-to-speech is playing. Tap it to bring it
        back."
    *   "Fade after: N s" slider (1–10), disabled while fade is off.
    *   "Faded opacity: N%" slider (20–70), disabled while fade is off.
*   Changes are written immediately (switches on change, sliders on release).
    There is no Save/Cancel.
*   All strings are new keys in `src/i18n/languages/en/strings.json`, read with
    `getString`. Types are regenerated with `pnpm run generate:string-types`.

### Other WebViews that load the controller

`src/screens/settings/SettingsReaderScreen/components/SettingsReaderWebView.tsx`
and `src/screens/settings/SettingsCustomCodeScreen/Components/SettingsWebView.tsx`
load the same `index.js`/`tts.css` to preview reader settings, with a
different config shape (`SettingsWebView` passes a generic settings object, so
`tts` may be absent). The new page code must work when `controllerPositions`,
`controllerStartFaded`, or the `tts` object itself is missing, and when
`tts-controller-moved` has no handler. `controllerSettings()` defaults and a
`?.` on the optional config fields cover this.

## Alternatives Considered

### Alternative A: Tap the reader screen to bring back a hidden controller

*   **Pros**: The controller could be hidden completely while listening.
*   **Cons**: A single tap on the reader already toggles the app bar and menu
    (`reader.post({type:'hide'})`, `assets/reader/js/core.js:1420`). One tap
    would do two things, or the tap handler would need a new mode.
*   **Reason for Rejection**: Rejected by author: conflicts with the existing
    tap-to-toggle-menu behavior. Replaced with a configurable fade.

### Alternative B: Hide the controller completely instead of fading it

*   **Pros**: Nothing covers the text.
*   **Cons**: Without Alternative A there is no way to get it back. A control at
    0% opacity is also invisible to sighted users while still focusable.
*   **Reason for Rejection**: Rejected by author in favor of a configurable
    opacity with a 20% minimum.

### Alternative C: Always remember the position (no toggle)

*   **Pros**: One fewer setting. Chapter swaps already keep the position today,
    so always-on would only close the reload gap.
*   **Cons**: Forces a behavior change on every user.
*   **Reason for Rejection**: Rejected by author: the feature should be a
    choice. With the toggle off, behavior stays as it is today.

### Alternative D: Save the position across app restarts or per novel

*   **Pros**: The controller would be in place even after restarting the app.
*   **Cons**: Needs persistent storage and a per-novel or global key.
    Contradicts the rule that opening a chapter from a menu starts from the
    default position.
*   **Reason for Rejection**: Rejected by author: a new reading session
    (menu navigation or app restart) uses the CSS default.

### Alternative E: Separate rows for each option directly in TTSTab

*   **Pros**: Options are visible without an extra tap.
*   **Cons**: Adds four rows to a tab that is already 550 lines.
*   **Reason for Rejection**: Rejected by author: one row opening a dialog
    keeps the TTS tab short.

### Alternative F: Tag each `getChapter` call with its navigation source

*   **Pros**: The menu-versus-sequential rule would be explicit in code
    instead of depending on the chapter drawer setting `loading`.
*   **Cons**: Every caller of `getChapter` / `navigateChapter` (footer, swipe,
    chapter-end buttons, auto-advance, drawer, search) would pass a new
    parameter. It duplicates what component lifetime already gives.
*   **Reason for Rejection**: Rejected by author: a ref inside `WebViewReader`
    produces the same rule with no new parameter. A test pins the drawer's
    `loading` behavior so the rule does not break silently.

### Alternative G: Restore the position after the page loads (`onLoadEnd`)

*   **Pros**: No change to the page's starting settings.
*   **Cons**: The controller is drawn at the default corner first and then
    jumps to the saved spot.
*   **Reason for Rejection**: Rejected by author: put the position into
    `initialReaderConfig` so the first paint is already correct.

### Alternative H: Store the settings in `ChapterGeneralSettings` or as a nested `tts.floatingController` object

*   **Pros**: `ChapterGeneralSettings` pushes are cheaper (no page
    re-measurement) and sit next to `TTSEnable`. A nested object groups the
    four keys under one name.
*   **Cons**: `ChapterGeneralSettings` is all booleans today and would split
    TTS options across two objects. A nested object needs two-level spreads on
    every write and defaults at two levels.
*   **Reason for Rejection**: Rejected by author in favor of flat keys in
    `ChapterReaderSettings.tts`, matching `autoPageAdvance` and `scrollToTop`.

### Alternative I: Reuse `html.no-animation` for Reduce animations / E-paper

*   **Pros**: No new class. The existing rule already turns off all
    transitions.
*   **Cons**: Would also turn off page-turn and scroll animations for those
    users, a behavior change outside this feature.
*   **Reason for Rejection**: Rejected by author: a controller-scoped
    `html.tts-reduce-motion` class affects only the fade.

### Alternative J: Turn the fade off entirely on E-paper

*   **Pros**: No partial-opacity rendering on E-paper screens.
*   **Cons**: Ignores a setting the user turned on themselves.
*   **Reason for Rejection**: Rejected by author: removing the animation is
    enough. The fade still applies at the chosen opacity.

### Alternative K: Remember expanded/collapsed state with the position

*   **Pros**: A user who keeps the controls expanded would not need to expand
    them again after a reload.
*   **Cons**: The expanded and collapsed widths differ, so the same position
    looks shifted between states. More state to save and restore.
*   **Reason for Rejection**: Rejected by author: the controller always comes
    back collapsed after a reload, as today.

### Alternative L: Fix the settings-push defect only, with no new settings

*   **Pros**: Smallest change. May solve part of the snap-back.
*   **Cons**: Does not cover page reloads (plugin `custom.js`,
    downloaded/online switches, theme changes, slow swaps), which reset the
    controller no matter how the binding is written. Does not add the fade.
*   **Reason for Rejection**: Rejected by author: the fix is included, but
    reloads within a session must also keep the position.

--------------------------------------------------------------------------------

### Future Improvements

*   **Translate the existing hardcoded TTSTab labels and controller
    aria-labels.** Out of scope here. New strings already use `getString`.

## Non-Functional Requirements

*   **Performance:** Dragging writes `position.val` on each `touchmove`, which
    re-runs only the controller's own bindings, about the same DOM work as
    today's direct style writes. The fade uses one `setTimeout` and a CSS
    opacity transition. Settings sliders write on release only, so each
    change sends one reader-settings push.
*   **Rollout & Rollback:** All new behavior is off by default. Rolling back
    to an older build leaves the four extra `tts` keys in MMKV, and the older
    build ignores them and keeps them on write. No migration in either
    direction.
*   **Security & Privacy:** No new data leaves the device. The new message
    payload is validated (finite numbers, known orientation) before use.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Phases

Each phase leaves the app buildable and ends with `pnpm run check` and
`pnpm run test:rn` passing. Item numbers refer to the file list below.

1.  **Settings keys.** Items 1, 2. New `tts` keys, defaults, range constants,
    and mock. No behavior change.
2.  **Controller state fix and resize clamp.** Items 3 (`controllerSettings()`,
    `currentOrientation()`, the `position` and `dragging` states, the
    `class` binding's `active` class, the `style` binding's `left`/`top`,
    `setControllerPosition`/`clampControllerToViewport` writing
    `position.val`, the drag handlers setting `dragging.val`,
    `controllerElement`, resize rules 2–3). The `faded`, `positioning`, and
    `wasPlayingBeforeLoading` states, the `faded`/`auto-fade`/`tts-positioning`
    classes, and the `--tts-controller-faded-opacity` property come in
    Phases 3–4, 6 (CSS rule 3 `.active`, replacing the old `.active` rule),
    12a, and the 12b cases tagged [P2]. Fixes the style-binding overwrite and
    the off-screen bug for all users.
3.  **Position memory.** Items 3 (`positioning` state and `tts-positioning`
    class, drag-end post, restore, seeded position store,
    `setControllerPositions`, resize rule 1), 5 (`ControllerPositions`,
    the `initialReaderConfig` declaration including `controllerPositions` and
    `controllerStartFaded`, and `setControllerPositions`), 6 (CSS rule 4
    `.tts-positioning`, added after rule 3), 7 (position ref, message handler,
    `controllerPositions` extras and shell field, the MMKV-listener
    true→false reset, the `areTTSSettingsEqual` comment), the 12b and 13
    cases tagged [P3], and 14.
4.  **Auto-fade.** Items 3 (`faded` and `wasPlayingBeforeLoading` states,
    `faded`/`auto-fade` classes, `--tts-controller-faded-opacity`, fade
    machine), 4, 5 (`playbackStateVan`
    declaration), 6 (insert CSS rules 1–2 above rule 3; add rule 5 after
    rule 4), 7 (`controllerStartFaded` extras, `reduceControllerMotion`),
    12c, and the 12b and 13 cases tagged [P4].
5.  **Settings UI.** Items 8, 9, 10, 11, 15.

### Target Files to Create/Modify

#### 1. `src/hooks/persisted/useSettings.ts` (Modify)

*   **Type / Scope**: TypeScript settings types and defaults.
*   **Proposed Changes**:
    *   Add to `ChapterReaderSettings.tts`:
        `rememberControllerPosition?: boolean`,
        `controllerAutoFade?: boolean`,
        `controllerFadeDelaySec?: number`,
        `controllerFadeOpacity?: number`.
    *   Add defaults to `initialChapterReaderSettings.tts`: `false`, `false`,
        `3`, `0.3`.
    *   In the `tts` merge inside `useChapterReaderSettings` (around line 483),
        add `?? default` for each new key, next to `autoPageAdvance`.
    *   Export range constants:
        `TTS_CONTROLLER_FADE_DELAY = { min: 1, max: 10, step: 1 }`,
        `TTS_CONTROLLER_FADE_OPACITY = { min: 0.2, max: 0.7, step: 0.05 }`.
        Add a comment that `assets/reader/js/index.js` duplicates these ranges,
        because a browser script cannot import them.
*   **Why**: Defines the settings type, stored defaults, and shared range
    constants.

#### 2. `src/hooks/persisted/__mocks__/useSettings.ts` (Modify)

*   **Type / Scope**: Jest manual mock.
*   **Proposed Changes**: Add the four new keys with default values to the
    mocked `tts` object. Duplicate the two range constants as literals to
    keep the manual mock self-contained.
*   **Why**: This manual mock applies wherever a test calls
    `jest.mock('@hooks/persisted/useSettings')`, including the new dialog
    test (Item 15).

#### 3. `assets/reader/js/index.js` (Modify)

*   **Type / Scope**: Reader page script (VanJS), `TTSController`.
*   **Proposed Changes**:
    *   `controllerSettings()`: reads `reader.readerSettings.val?.tts?.…` and
        returns `{ rememberPosition, autoFade, delayMs, opacity }`. Rules:
        *   booleans default to `false`;
        *   a delay that is not a finite number falls back to 3 s, and
            otherwise is clamped to 1–10 s (99 becomes 10); the result is
            multiplied by 1000 into `delayMs`;
        *   an opacity that is not a finite number falls back to 0.3, and
            otherwise is clamped to 0.2–0.7 (0 becomes 0.2).

        The ranges are duplicated from `useSettings.ts`, with a comment
        saying so.
    *   `currentOrientation()`: returns
        `innerWidth > innerHeight ? 'landscape' : 'portrait'`. Used by the
        drag-end post, the initial restore, and the resize listener.
    *   New states inside `TTSController`: `position`
        (`van.state(null | {left, top})`), `dragging`, `faded`, `positioning`,
        and `wasPlayingBeforeLoading` (all `van.state(false)`). `collapsed`
        stays.
    *   `controllerElement`: assign the element that `div(...)` returns
        (`index.js:571`) to `controllerElement` before `TTSController`
        returns it. Remove the lazy `??=` lookups at `:422, :440, :488`. This
        guarantees the restore and resize clamps never run against `null`.
    *   `setControllerPosition` and `clampControllerToViewport` write
        `position.val` instead of `style.left/top/right/bottom`. When
        `position.val` is set, `clampControllerToViewport` computes from
        `position.val` and `controllerElement.offsetWidth/offsetHeight`.
        Only when `position.val` is null does it read
        `getBoundingClientRect()`.
    *   `class` binding produces exactly: `hidden` (TTS off), `collapsed`,
        `active` (`dragging.val`), `faded` (`faded.val`), `auto-fade`
        (`controllerSettings().autoFade`), `tts-positioning`
        (`positioning.val`). The drag handlers set `dragging.val` instead of
        calling `classList.add/remove('active')`.
    *   `style` binding: keeps the current `TTSEnable` on/off strings, adds
        `left`/`top`/`right: auto`/`bottom: auto` from `position.val` when it
        is set, and adds `--tts-controller-faded-opacity` from
        `controllerSettings().opacity`. The inline `transition = 'none'`
        during a drag moves into the `.active` CSS rule.
    *   Drag-end posts:
        *   `endBubbleDrag` captures `shouldExpand = !moved` before
            `finishBubbleDrag()` resets `moved`, and posts when
            `!shouldExpand`.
        *   `endDrag` posts only when the event type is `touchend` and
            `moved` is true. A `touchcancel` never posts. Neither does
            `cancelBubbleDrag`.
        *   The post is `reader.post({ type: 'tts-controller-moved', data: {
            left, top, orientation: currentOrientation() } })`, with
            `left`/`top` from `position.val`.
        *   `clampControllerToViewport` never posts.
    *   Initial position. On creation, read
        `initialReaderConfig?.controllerPositions?.[currentOrientation()]`.
        If present:
        1.  Set `position.val` to it right away, so the first paint is
            already there.
        2.  Set `positioning.val = true`.
        3.  In the next animation frame, clamp and set
            `positioning.val = false`.
    *   Initial fade. If `initialReaderConfig?.controllerStartFaded` is true,
        start with `faded.val = true`, `wasPlayingBeforeLoading.val = true`,
        and `tts.playbackStateVan.val = 'loading'`. Set these before any of
        the three fade `van.derive`s (below) is created.
    *   Page-side position store `savedPositions`, seeded on creation from
        `initialReaderConfig?.controllerPositions ?? {}`. `TTSController`
        assigns `window.reader.setControllerPositions = positions => {
        savedPositions = positions ?? {} }` onto the `reader` object created
        in `core.js`. Parameter type: `{ portrait?: {left: number; top:
        number}; landscape?: {left: number; top: number} } | null`.
    *   Controller-owned `resize` listener, rAF-debounced, one per page. It
        implements the three rules in Technical Plan Part 3.
        *   `lastOrientation` is set to `currentOrientation()` when the
            controller is created and updated at the end of every resize,
            whether or not remember is on.
        *   Rule 1: if remember is on and `currentOrientation()` differs from
            `lastOrientation`, set `position.val =
            savedPositions[currentOrientation()] ?? null`, then clamp if it is
            not null.
        *   It is kept separate from `core.js:1144`, which is a 100 ms
            page-layout refresh.
    *   Fade machine (Technical Plan Part 4):
        *   `const eligible = van.derive(...)` computes the condition from
            `controllerSettings().autoFade`, `TTSEnable`, `collapsed`,
            `dragging`, `tts.playbackStateVan`, and `wasPlayingBeforeLoading`.
        *   A second `van.derive` reads `eligible.val` and keeps the previous
            value. On the first run the previous value is set to the current
            one, and if `eligible.val` is false, `faded.val` is set to false.
            After that, a false→true change starts the timer; a true→false
            change clears it and sets `faded.val = false`.
        *   A third `van.derive` on `tts.playbackStateVan` updates
            `wasPlayingBeforeLoading` per the transition table.
        *   There is one `setTimeout` with `controllerSettings().delayMs`.
            When it fires, it sets `faded.val = true`.
        *   Two listeners on the controller root, registered with
            `controllerElement.addEventListener('touchstart' | 'click', fn,
            { capture: true })` (not VanJS props, since the root already has
            an `onclick`). Both set `faded.val = false`, clear the timer, and
            restart it if `eligible.val` is still true. Neither listener
            calls `stopPropagation` or `preventDefault`.
        *   `tts.reset()` does not clear the fade timer.
*   **Why**: All controller behavior (position, fade, defect fix, resize
    clamp) lives here.

#### 4. `assets/reader/js/core.js` (Modify)

*   **Type / Scope**: Reader page core, `window.tts`.
*   **Proposed Changes**:
    *   Add `this.playbackStateVan = van.state('idle')` in the `tts`
        constructor.
    *   In `setPlaybackState(state)`, set `this.playbackStateVan.val = state`
        as the first statement. Because the assignment comes first,
        `playbackStateVan` already holds `idle` or `error` when
        `setPlaybackState` calls `reset()`.
    *   `reset()` itself does not touch `playbackStateVan`, so the chapter-swap
        call in `showChapter` (`core.js:1221`) keeps the last state during
        auto-advance.
    *   `reader.post` (`core.js:109`) is not changed.
*   **Why**: The fade needs a reactive playback state that chapter swaps do
    not clear. Item 12c keeps the existing traversal tests working with this
    change.

#### 5. `assets/reader/js/index.d.ts` (Modify)

*   **Type / Scope**: Type declarations for the page globals.
*   **Proposed Changes**:
    *   Phase 3: add a global declaration for `initialReaderConfig`, which is
        not declared today:

        ```text
        declare global {
          const initialReaderConfig: {
            readerSettings: ChapterReaderSettings;
            chapterGeneralSettings: ChapterGeneralSettings;
            novel: NovelInfo;
            chapter: ChapterInfo;
            batteryLevel: number;
            autoSaveInterval: number;
            DEBUG: boolean;
            strings: Record<string, string>;
            controllerPositions?: ControllerPositions | null;
            controllerStartFaded?: boolean;
          };
        }
        type ControllerPositions = {
          portrait?: { left: number; top: number };
          landscape?: { left: number; top: number };
        };
        ```

        Use the type names already imported in `index.d.ts` for settings,
        novel, and chapter. Also declare
        `reader.setControllerPositions(positions: ControllerPositions | null): void`.
    *   Phase 4: declare `tts.playbackStateVan: State<string>`.
    *   The new `tts` settings keys need no declaration. They come in through
        `State<ChapterReaderSettings>`.
*   **Why**: Keeps the declaration file in step with the script for editor
    type hints.

#### 6. `assets/reader/css/tts.css` (Modify)

*   **Type / Scope**: Controller styles.
*   **Proposed Changes**: Keep the existing base rule (`opacity: 0.78`, no
    transition). Delete the current `.active` rule at `tts.css:72-74` and put
    rules 1–5 in its place, in this order. Rules 1–4 have equal specificity,
    so declaration order decides among them. Rule 5 wins by higher
    specificity.
    1.  `#TTS-Controller.auto-fade { opacity: 1; transition: opacity 200ms ease; }`
    2.  `#TTS-Controller.faded { opacity: var(--tts-controller-faded-opacity, 0.3); }`
    3.  `#TTS-Controller.active { opacity: 1; transition: none; }`
    4.  `#TTS-Controller.tts-positioning { opacity: 0; transition: none; }`
    5.  `html.tts-reduce-motion #TTS-Controller { transition: none; }`
*   **Why**: Opacity values and transitions are declared in CSS. JS only
    toggles classes and sets `--tts-controller-faded-opacity`. With fade off,
    the controller has no opacity transition, matching today's base rule.

#### 7. `src/screens/reader/components/WebViewReader.tsx` (Modify)

*   **Type / Scope**: React Native host of the reader WebView.
*   **Proposed Changes**:
    *   Local types: `type SavedPosition = { left: number; top: number }` and
        `type ControllerPositions = { portrait?: SavedPosition; landscape?:
        SavedPosition }`. `const controllerPositionRef =
        useRef<ControllerPositions>({})`.
    *   Add `useAppSettings` to the existing `@hooks/persisted` import at
        `:19` (a second import line would trip `no-duplicate-imports`).
        Call `const { reduceAppAnimations, ePaperOptimizations } =
        useAppSettings()` **above** `useState(() => createShell(...))`
        (`:573`), so `createShell` never hits a temporal-dead-zone error.
    *   Extend the `ReaderShell` type (`:180-192`) with
        `controllerPositions: ControllerPositions | null`,
        `controllerStartFaded: boolean`, and
        `reduceControllerMotion: boolean`.
    *   Change `createShell` (`:560-571`) to
        `createShell(payload, extras: { controllerPositions?:
        ControllerPositions | null; controllerStartFaded?: boolean } = {})`. `createShell` reads no refs.
        It fills the new fields next to `generalSettings` and `batteryLevel`:
        *   `controllerPositions: extras.controllerPositions ?? null`
        *   `controllerStartFaded: extras.controllerStartFaded ?? false`
        *   `reduceControllerMotion: reduceAppAnimations ||
            ePaperOptimizations` (from the render closure, like `theme`)
    *   The `useState` initializer (`:573`) calls `createShell(payload)`
        with no extras. On mount the position ref is empty and no
        auto-advance is in flight, so `null`/`false` are the right values.
    *   In the swap/reload effect, before `setShell(createShell(payload,
        extras))` (`:667`), compute the extras from the refs (allowed in an
        effect):
        *   `const storedReaderSettings = readReaderSettings()` (renamed so it
            does not shadow the `readerSettings` state at `:310`)
        *   `controllerPositions:
            storedReaderSettings.tts?.rememberControllerPosition === true
            ? { ...controllerPositionRef.current } : null`
        *   `controllerStartFaded:
            storedReaderSettings.tts?.controllerAutoFade === true &&
            ttsTransitionInFlightRef.current` (see Technical Plan Part 4 for
            why not `ttsChapterTransitionRef`)
    *   Update the comment at `:682` ("`createShell` only reads values that
        are dependencies already"). `createShell` now also reads
        `reduceAppAnimations` and `ePaperOptimizations`, which deliberately do
        not trigger a swap or reload. While a page is open, the class toggle
        below handles them.
    *   In the `source` memo (deps stay `[shell]`):
        *   Add `controllerPositions: shell.controllerPositions` and
            `controllerStartFaded: shell.controllerStartFaded` to
            `initialReaderConfig`.
        *   Add `tts-reduce-motion` to the `<html>` class list next to
            `no-animation` (`:718-720`) when `shell.reduceControllerMotion`.
        *   None of these fields go into `buildShellKey`.
    *   `const reduceControllerMotionRef = useRef(reduceAppAnimations ||
        ePaperOptimizations)`. It is read only in effects and `onLoadEnd`,
        never in render. An effect on
        `[reduceAppAnimations, ePaperOptimizations, webViewRef]` sets
        `reduceControllerMotionRef.current` and injects
        `document.documentElement.classList.toggle('tts-reduce-motion',
        <bool>); true;`. The existing `onLoadEnd` handler injects the same
        toggle from `reduceControllerMotionRef.current`, because scripts
        injected before load are dropped (`:583`).
    *   New `onMessage` case `'tts-controller-moved'`. Accept it only if
        `typeof left === 'number' && Number.isFinite(left) && left >= 0`, the
        same for `top` (so TypeScript narrows them to `number`), and
        `orientation` is `'portrait'` or `'landscape'`; otherwise ignore it. If
        `readerSettingsRef.current.tts?.rememberControllerPosition` is true,
        store `{ left, top }` under its orientation and inject
        `window.reader?.setControllerPositions?.(${JSON.stringify(controllerPositionRef.current)}); true;`.
    *   In the MMKV listener for `CHAPTER_READER_SETTINGS`, compare
        `readerSettingsRef.current.tts?.rememberControllerPosition` (still the
        old value, since the ref updates in the effect at `:318-320`) with
        `newReaderSettings.tts?.rememberControllerPosition`. On true→false,
        reset the ref to `{}` and inject
        `window.reader?.setControllerPositions?.({}); true;`.
    *   Add a comment above `areTTSSettingsEqual` noting that the floating
        controller keys are UI-only and intentionally not compared.
*   **Why**: Holds the session-scoped position and passes the settings, the
    start-faded flag, and the reduce-motion class to the page.

In Items 8 and 9, a bare key name in prose (for example `rememberPosition`)
means the full key under `readerScreen.ttsController.` (here
`readerScreen.ttsController.rememberPosition`). Code literals always use the
full key.

#### 8. `src/screens/reader/components/ReaderBottomSheet/TtsControllerSettingsDialog.tsx` (Create)

*   **Type / Scope**: React Native dialog component, plus an exported pure
    summary helper.
*   **Proposed Changes**:
    *   Follow the structure of
        `src/screens/reader/components/TtsSleepTimerDialog.tsx`, which uses
        the compound `Dialog` (`Dialog.Root` / `Header` / `Title` / `Content`
        / `Actions` / `Action`). Title: `dialogTitle`.
    *   Import components from their own paths, as `TtsSleepTimerDialog.tsx:5`
        does, not from the `@components` barrel (which would load modules the
        Item 15 test does not mock): `Dialog` from `@components/Dialog`,
        `SwitchItem` from `@components/Switch/SwitchItem`, `Slider` from
        `@components/Slider/Slider`.
    *   Props: `visible: boolean`, `onDismiss: () => void`.
    *   Import `useChapterReaderSettings` from
        `@hooks/persisted/useSettings` (not the barrel), so the manual mock
        reaches it in Item 15. Read `tts` from it and write with
        `setChapterReaderSettings({ tts: { ...tts, key: value } })`.
    *   Two `SwitchItem`s (`src/components/Switch/SwitchItem.tsx`; pass
        `theme`, toggle via `onPress`) with the `rememberPosition` /
        `rememberPositionDesc` and `autoFade` / `autoFadeDesc` strings.
        `SwitchItem` is used instead of TTSTab's `ReaderSheetPreferenceItem`
        because the dialog is not a bottom-sheet row.
    *   Two `Slider`s (`src/components/Slider/Slider.tsx`) using the range
        constants. Keep a local value while sliding and write in
        `onSlidingComplete`, following `dragRate`/`dragPitch` in
        `TTSTab.tsx:312-313, 386-401`. The local values are `undefined` when
        the user is not sliding, so labels fall back to the stored value and
        then the default, as `TTSTab.tsx:388` does with
        `dragRate ?? tts?.rate ?? 1`:
        `getString('readerScreen.ttsController.fadeDelay', { seconds:
        dragDelay ?? tts?.controllerFadeDelaySec ?? 3 })` and
        `getString('readerScreen.ttsController.fadeOpacity', { percent:
        Math.round((dragOpacity ?? tts?.controllerFadeOpacity ?? 0.3) * 100)
        })`. Clear the local value after `onSlidingComplete`. Both sliders are `disabled` while
        `controllerAutoFade` is false.
    *   Export a pure helper `getTtsControllerSummary(tts):
        string`. It applies the defaults (delay 3, opacity 0.3) and returns:
        *   `getString('readerScreen.ttsController.summaryOff')` when neither
            `rememberControllerPosition` nor `controllerAutoFade` is true;
        *   `getString('readerScreen.ttsController.summaryRemember')` when
            only `rememberControllerPosition` is true;
        *   `fadeText = getString('readerScreen.ttsController.summaryFade',
            { percent: Math.round(controllerFadeOpacity * 100), seconds:
            controllerFadeDelaySec })` when only `controllerAutoFade` is true;
        *   `getString('readerScreen.ttsController.summaryBoth', { remember:
            getString('readerScreen.ttsController.summaryRemember'), fade:
            fadeText })` when both are true.
    *   `theme` from `useTheme` (`@hooks/persisted/useTheme`), as
        `TtsSleepTimerDialog.tsx:6` does. Slider testIDs (on the `Slider`'s
        outer View): `fade-delay-slider`, `fade-opacity-slider`.
    *   A single action labelled `getString('common.close')`. No Save/Cancel.
*   **Why**: Keeps the new UI out of the 550-line `TTSTab.tsx`.

#### 9. `src/screens/reader/components/ReaderBottomSheet/TTSTab.tsx` (Modify)

*   **Type / Scope**: TTS tab of the reader bottom sheet.
*   **Proposed Changes**:
    *   Inside the block shown when `TTSEnable` is on, after the "Scroll to
        Top" item (`TTSTab.tsx:439-451`), add a `List.Item` titled
        `getString('readerScreen.ttsController.rowTitle')` with
        `right="chevron-right"` and `theme={theme}`, as the Engine and Voice
        rows do (`:373, :382`).
    *   Its description is `getTtsControllerSummary(tts)`, imported from
        Item 8.
    *   Tapping the row sets local state `controllerDialogVisible = true`.
        Render `TtsControllerSettingsDialog` with that state.
*   **Why**: Single entry point for the new options.

#### 10. `src/i18n/languages/en/strings.json` (Modify)

*   **Type / Scope**: Source-of-truth English strings.
*   **Proposed Changes**: Add a new group `readerScreen.ttsController`,
    mirroring `readerScreen.ttsSleepTimer`:
    *   `rowTitle`: "Floating button settings"
    *   `summaryOff`: "Off"
    *   `summaryRemember`: "Remember position"
    *   `summaryFade`: "Fade to %{percent}% after %{seconds} s"
    *   `summaryBoth`: "%{remember} · %{fade}"
    *   `dialogTitle`: "Floating button settings"
    *   `rememberPosition`: "Remember position between chapters"
    *   `rememberPositionDesc`: "Kept while you move between chapters in the
        reader. Resets when you open a chapter from a list or restart the
        app."
    *   `autoFade`: "Fade while reading aloud"
    *   `autoFadeDesc`: "Fades the collapsed button while text-to-speech is
        playing. Tap it to bring it back."
    *   `fadeDelay`: "Fade after: %{seconds} s"
    *   `fadeOpacity`: "Faded opacity: %{percent}%"

    The Close action reuses the existing `common.close`.
*   **Why**: AGENTS.md requires new strings in `en/strings.json` only.

#### 11. `src/i18n/types/index.ts` (Regenerate)

*   **Type / Scope**: Generated string key types.
*   **Proposed Changes**: Regenerated by `pnpm run generate:string-types`
    after Item 10. Not hand-edited.
*   **Why**: `getString` keys are type-checked.

#### 12a. `src/screens/reader/utils/__tests__/readerTestHarness.ts` (Create) and `src/screens/reader/utils/__tests__/readerCore.test.ts` (Modify)

*   **Type / Scope**: Shared jsdom test helpers.
*   **Proposed Changes**:
    *   Move these from `readerCore.test.ts` into the new harness file and
        export them: the `Posted` and `ReaderWindow` types (`:10-18`),
        `SCRIPTS` (`:20-30`), `VIEWPORT` and `CHAPTER_HEIGHT` (`:32-33`),
        `makeChapter` (`:35-41`), `strings` (`:43-48`), `settle`
        (`:50`, signature `settle(window, ms = 40)`), and `loadReader`
        (`:53-198`, including its `postMessage` stub at `:105-106`, which
        records every message). `readerCore.test.ts` imports what it still
        uses (`loadReader`, `settle`, `makeChapter`, `VIEWPORT`,
        `CHAPTER_HEIGHT`, and of the types only `ReaderWindow`), and drops
        its now-unused `readFileSync`, `join`, `JSDOM`, and `VirtualConsole`
        imports (`:1-3`), because `noUnusedLocals` is on
        (`tsconfig.json:11`). No behavior change.
    *   Define `innerWidth`/`innerHeight` with `writable: true,
        configurable: true`.
    *   In `beforeParse`, next to the existing `scrollIntoView` stub, add
        `win.document.elementsFromPoint = () => []`. jsdom has no
        `elementsFromPoint`, and `moveDrag` calls it (`index.js:457`). With an
        empty result there is no hover element, so `endDrag` never calls
        `tts.start`.
    *   Stub `offsetWidth`/`offsetHeight` on `#TTS-Controller` to 48×48, the
        same way the chapter element's layout is stubbed (`:134-150`).
    *   Add `resizeViewport(window, width, height)`, which sets both values
        and dispatches `resize`.
    *   Let `loadReader` take three new options:
        *   `readerSettings`: shallow-merged over the default
            `{ theme, fontFamily, tts: {} }` (`:81`);
        *   `replaceReaderSettings: true`: uses `readerSettings` as-is
            instead of merging (for the "tts absent" case);
        *   `configExtras`: merged into `initialReaderConfig`, for
            `controllerPositions` and `controllerStartFaded`.
*   **Why**: Item 12b needs the same page setup, a resizable viewport, known
    controller size, drag support, and custom start config.

#### 12b. `src/screens/reader/utils/__tests__/ttsController.test.ts` (Create)

*   **Type / Scope**: jsdom tests for the page controller, using Item 12a.
    Each case is tagged with the phase that makes it pass. The jsdom window uses real timers, so Jest fake timers do
    not apply. Tests wait through `await settle(window, ms)`. Fade tests
    create the page with `readerSettings: { tts: { controllerAutoFade: true,
    controllerFadeDelaySec: 1 } }` and wait `await settle(window, 1100)`.
    Class and style assertions run after `await settle(window)` so VanJS has
    applied its asynchronous binding updates. No case waits longer than
    about 3 s in total (at most two fade cycles), which keeps every test
    under the 10 s `testTimeout` (`jest.config.js:88`).
*   **Proposed Changes**: Test cases. Viewport 400×800 (portrait) unless
    stated, controller 48×48, 8 px margin, so the largest allowed position is
    `left` 344, `top` 744.
    *   [P2] Regression test for the style-binding overwrite defect: after a
        drag to `{left: 100, top: 200}`, a general-settings push
        (`reader.generalSettings.val = {...}`, keeping `TTSEnable: true` so
        the visible style string stays in use) keeps `left: 100px; top:
        200px`.
    *   [P3] A bubble drag end, and a drag on `.tts-drag-handle` ending in
        `touchend` (`endDrag`), each post `tts-controller-moved` with `left`,
        `top`, and orientation. A tap (no move), a `touchcancel`, and an
        expand/collapse clamp do not post.
    *   [P3] Restore: `configExtras.controllerPositions = { portrait: {left: 100,
        top: 200} }` places the controller at 100/200, with no
        `tts-positioning` class after `settle`. `{ portrait: {left: 390,
        top: 790} }` is clamped to 344/744. With only a `landscape` entry,
        the controller has no inline `left`/`top` (CSS default).
    *   [P3] Resize via `resizeViewport`, remember on:
        *   with both entries seeded from `controllerPositions`, rotating to
            800×400 moves the controller to the landscape entry, without any
            `setControllerPositions` call;
        *   with only a portrait entry, rotating to 800×400 sets the default
            position (no inline `left`/`top`);
        *   a same-orientation resize to 400×600 clamps `top: 744` to 544.
    *   [P2] Resize, remember off: with a dragged position, rotating clamps
        it; with no position, nothing changes.
    *   [P3] `lastOrientation` tracking: with remember off, rotate to
        800×400. Then turn remember on (assign `reader.readerSettings.val`),
        call `reader.setControllerPositions({ portrait: {left: 100, top:
        200} })`, and rotate back to 400×800. The controller moves to
        100/200, which shows that `lastOrientation` was updated while
        remember was off.
    *   [P4] Fade, with `controllerAutoFade` on:
        *   `setPlaybackState('playing')` adds `faded` after the delay;
        *   expanding removes it, and collapsing restarts the count;
        *   `paused`, `idle`, `completed`, and `error` remove it;
        *   `loading` after `playing` keeps it, and `loading` before any
            `playing` does not start the count;
        *   `reader.setChapter` during `loading` keeps it;
        *   a page created with `configExtras.controllerStartFaded: true`
            (and `controllerAutoFade: true` in `readerSettings`) starts
            faded and stays faded when `playing` arrives;
        *   a page created with `controllerStartFaded: true` but
            `controllerAutoFade: false` does not have `faded`.
    *   [P4] Un-fade, each on its own page so drag state and the 500 ms
        `lastBubbleTouchEnd` guard (`index.js:546`) do not interfere:
        *   a `touchstart` dispatched on the `#TTS-Controller` root removes
            `faded`;
        *   a `click` dispatched on the collapsed, faded `#TTS-Controller`
            root removes `faded` while the controller stays collapsed. This
            proves the capture `click` listener itself works, because the
            root's own `onclick` only stops propagation (`index.js:585`);
        *   a `click` dispatched on `.tts-collapse-toggle` (the TalkBack
            path) removes `faded`, and the toggle's own handler still runs
            (the controller expands).
    *   [P4] With `controllerAutoFade` off, the controller never gets `faded`
        or `auto-fade`.
    *   [P4] Settings robustness, observed through the controller's
        `--tts-controller-faded-opacity` style property and fast fade
        checks:
        *   with `tts: {}`, and with `tts` absent (`replaceReaderSettings`),
            the property is `0.3` and nothing fades;
        *   opacity 0 gives `0.2`, and opacity 0.9 gives `0.7`;
        *   delay 0 is clamped to 1 s: `faded` is not present after
            `settle(window, 500)`, and is present after a further
            `settle(window, 600)`;
        *   setting `reader.readerSettings.val` with opacity `NaN` or
            `'abc'` gives `0.3`;
        *   delay `NaN` falls back to 3 s: `faded` is not present after
            `settle(window, 1100)`.
        *   The 10 s upper bound is not tested. It shares its structure with
            the tested lower bound and the opacity clamp.
    *   [P3] With `initialReaderConfig` lacking `controllerPositions` and
        `controllerStartFaded`, the page loads without errors. With the
        harness's `postMessage` stub (in `readerTestHarness.ts`, moved from
        `readerCore.test.ts:105-106`), a drag end posts
        `tts-controller-moved` and does not throw.
*   **Why**: Covers the page-side position, fade, and clamp logic.

#### 12c. `src/screens/reader/utils/__tests__/ttsTraversal.test.ts` (Modify)

*   **Type / Scope**: Existing tests for the `window.tts` traversal (Phase 4).
*   **Proposed Changes**: `loadTtsTraversal` runs the `window.tts` block from
    `core.js` in a `runInNewContext` sandbox that has only `document`,
    `reader`, and `window` (`:74-90`). Add `van: { state: (v: unknown) =>
    ({ val: v }) }` to that context, and add `van` to the context's type
    annotation.
*   **Why**: Item 4 calls `van.state` in the `tts` constructor. Without the
    stub, every `loadTtsTraversal` call throws `ReferenceError: van is not
    defined`, and Phase 4 fails `pnpm run test:rn`.

#### 13. `src/screens/reader/components/__tests__/WebViewReader.test.tsx` (Modify)

*   **Type / Scope**: RN component tests.
*   **Proposed Changes**:
    *   **Setup changes first:**
        *   Add module-level `let` variables `mockReaderSettings`,
            `mockTtsState`, `mockAppSettings`, and `mockMmkvListener`. A new
            top-level `beforeEach` (above the three existing `describe`
            blocks and their own `beforeEach`s at `:244, :415, :457`) resets
            them to `{ ...initialChapterReaderSettings, tts: {} }` (imported
            from `@hooks/persisted/useSettings`, which this test does not
            mock), `'idle'`, `{ reduceAppAnimations: false,
            ePaperOptimizations: false }`, and `undefined`. A bare
            `{ tts: {} }` must not be used: `WebViewReader` uses the stored
            object without merging defaults (`:310-314`), so `removeText`
            would be undefined, and the existing rebuild test (`:367-390`)
            would throw in `customCode.ts:91`.
        *   The `@utils/mmkv/mmkv` mock (`:82-88`) returns
            `mockReaderSettings` for the `CHAPTER_READER_SETTINGS` key
            (`useSettings.ts:43`) and keeps its existing `INSTALL_PLUGINS`
            branch (`:83-84`).
        *   `addOnValueChangedListener` stores its callback in
            `mockMmkvListener` so a test can fire it, and still returns
            `{ remove: jest.fn() }` so unmount cleanup (`WebViewReader.tsx:532`)
            does not throw.
        *   `useAppSettings` in the `@hooks/persisted` mock (`:75-78`)
            becomes `() => mockAppSettings`, the plain-function pattern used
            in `ChapterDrawer.test.tsx:29`.
        *   The `useTtsSession` mock (`:104-118`) keeps its single `session`
            object and gains a getter `get state() { return mockTtsState; }`.
            A fresh object per call is not allowed: new `jest.fn()`,
            `progress`, and `sleepTimer` identities would re-run effects
            (`WebViewReader.tsx:336-341, 420-429, 440-447, 534`) and upset the
            existing `injected()` assertions.
        *   **Setup-order rule:** `WebViewReader` reads reader settings from
            MMKV once, at mount (`WebViewReader.tsx:310-314`), and its
            `readerSettingsRef` holds that same object. Set every
            reader-settings value a test needs on `mockReaderSettings`
            **before** `renderLoadedReader()`. Changing it in place is fine
            before mount. After mount, always **replace** it
            (`mockReaderSettings = { ...mockReaderSettings, tts: { ... } }`)
            and then call `mockMmkvListener('CHAPTER_READER_SETTINGS')`
            inside `act`. Changing it in place after mount would also change
            the old value the listener compares against.
        *   To drive an auto-advance reload, in order:
            1.  Before mount, set `mockReaderSettings.tts = {
                autoPageAdvance: true, controllerAutoFade: true }` (on the
                full default object from `beforeEach`) and push a plugin with
                `customJS`
                into `mockInstalledPlugins` (as the existing test at `:287`
                does; the custom.js check reads installed plugins,
                `WebViewReader.tsx:174-177`, not the chapter).
            2.  `const view = renderLoadedReader()`.
            3.  After mount (because `setContext` inside
                `renderLoadedReader` sets a bare `navigateChapter`, `:185`),
                set `mockContext = { ...mockContext, navigateChapter:
                jest.fn(() => new Promise(() => {})) }`. A bare `jest.fn()`
                resolves to `undefined`, which makes the `loading` effect call
                `stopTts()`/`cancelTtsTransition()` and clear
                `ttsTransitionInFlightRef`.
            4.  Set `mockTtsState = 'loading'` and call `view.rerender(ui())`.
                This starts the transition (`WebViewReader.tsx:343-353`).
            5.  `goToChapter(view, makeChapter(2), ...)`.
            6.  Assert on the new `source.html`.

            For the "outside auto-advance" variant, skip steps 3 and 4.
    *   **Cases** (each tagged with the phase that makes it pass):
        *   [P3] Remember on (set before mount): a `tts-controller-moved` message
            is stored and appears in `initialReaderConfig.controllerPositions`
            after a forced reload (custom.js plugin, `goToChapter`). With
            remember off, the message is ignored and `controllerPositions` is
            `null`.
        *   [P3] Payloads with negative, `null`, or string `left`/`top`, or an
            unknown orientation, are ignored. (`NaN` cannot be sent: the
            message passes through `JSON.stringify`, which turns it into
            `null`, so the `null` case covers it.)
        *   [P3] Remount: with remember on, send a `tts-controller-moved`
            message and confirm a forced reload carries it in
            `controllerPositions`. Then unmount, mount again, and force a
            reload. `controllerPositions` is now `{}`.
        *   [P3] Switching remember from true to false (replacing
            `mockReaderSettings`, then firing `mockMmkvListener`) injects
            `window.reader?.setControllerPositions?.({})`, and a following
            forced reload has `controllerPositions: null`.
        *   [P4] During an auto-advance reload with `controllerAutoFade` on,
            `initialReaderConfig.controllerStartFaded` is `true`. In the
            "outside auto-advance" variant it is `false`.
        *   [P4] Mounting with `reduceAppAnimations: true` puts
            `tts-reduce-motion` on `<html>` in the first `source.html`, and
            so does `ePaperOptimizations: true`. Toggling either after mount
            does not change `source` (no reload) and injects the
            `classList.toggle` script. Firing `onLoadEnd` injects it again.
*   **Why**: Covers the RN half of the round trip and the session rule.

#### 14. `src/screens/reader/components/ChapterDrawer/__tests__/ChapterDrawer.test.tsx` (Modify)

*   **Type / Scope**: RN component test.
*   **Proposed Changes**: Extend the existing "opens the pressed chapter" test
    (`:163-170`). It already asserts `setLoading(true)`. Also assert
    `chapterContext.setLoading.mock.invocationCallOrder[0] <
    chapterContext.getChapter.mock.invocationCallOrder[0]`. Add a comment
    that the TTS controller position reset depends on the drawer unmounting
    the reader through `loading`.
*   **Why**: Pins the invariant behind "opening a chapter from the drawer
    resets the controller to its default position."

#### 15. `src/screens/reader/components/ReaderBottomSheet/__tests__/TtsControllerSettingsDialog.test.tsx` (Create)

*   **Type / Scope**: RN component test using `render` from `@test-utils`.
*   **Proposed Changes**:
    *   **Setup.** Copy the mock block and `TestWrapper` from
        `TtsSleepTimerDialog.test.tsx:7-61`: the
        `@components/AppErrorBoundary/AppErrorBoundary`,
        `@screens/novel/NovelContext`, `@hooks/persisted/useTheme`, and
        `@hooks/persisted` barrel mocks. The barrel mock is needed because
        `Slider.tsx:7` and `Dialog.tsx` import from the barrel. Also add
        `jest.mock('@hooks/persisted/useSettings')` (the manual mock from
        Item 2). Keep `getString` real, so labels are the English text.
    *   **Per-test settings.** The manual mock creates a new
        `setChapterReaderSettings` on each call, so override it per test with
        a full object. The real hook's inferred return type makes all eight
        `tts` keys required (`rate`, `pitch`, `autoPageAdvance`,
        `scrollToTop`, and the four new ones after Item 1), so a partial
        literal fails `tsc`. Use a test helper:
        `const makeTts = (overrides = {}) => ({ rate: 1, pitch: 1,
        autoPageAdvance: false, scrollToTop: true, rememberControllerPosition:
        false, controllerAutoFade: false, controllerFadeDelaySec: 3,
        controllerFadeOpacity: 0.3, ...overrides })`, and
        `jest.mocked(useChapterReaderSettings).mockReturnValue({
        ...initialChapterReaderSettings, tts: makeTts({ ... }),
        setChapterReaderSettings: mockSet, saveCustomReaderTheme: jest.fn(),
        deleteCustomReaderTheme: jest.fn() })`, with
        `initialChapterReaderSettings` imported from the mocked module.
    *   **Sliders.** The testIDs from Item 8 are on the `Slider`'s outer View
        (`Slider.tsx:89`). The props the cases need (`enabled`,
        `onValueChange`, `onValueChangeFinished`) are on the inner native
        mock element, which always has `testID: 'native-slider'`
        (`test/mocks/nativeModules.js:121-122`). Get it with
        `within(screen.getByTestId('fade-delay-slider')).getByTestId('native-slider')`.
    *   **Cases:**
        *   Pressing the remember switch calls `mockSet` with `{ tts: {
            ...tts, rememberControllerPosition: true } }`. Pressing the fade
            switch writes `controllerAutoFade: true`.
        *   With fade off, both inner sliders have `props.enabled === false`.
        *   Release: inside `act`, call `props.onValueChange(5)` then
            `props.onValueChangeFinished()` on the delay slider (following
            `src/components/__tests__/Slider.test.tsx:16-22`). `mockSet` is
            called once, with `controllerFadeDelaySec: 5`.
        *   With opacity 0.3 and delay 3, the labels read "Faded opacity: 30%"
            and "Fade after: 3 s".
        *   `getTtsControllerSummary` returns "Off", "Remember position",
            "Fade to 30% after 3 s", and "Remember position · Fade to 30%
            after 3 s" for the four combinations of
            `rememberControllerPosition` and `controllerAutoFade`.
*   **Why**: The dialog and the TTSTab row summary are user-facing.

### Files intentionally not changed

*   `android/app/src/main/assets/**`: generated at prebuild from
    `assets/reader/`.
*   `src/screens/reader/utils/readerShell.ts`: the new shell fields must not
    be part of the shell key.
*   `src/screens/settings/SettingsReaderScreen/components/SettingsReaderWebView.tsx`
    and `src/screens/settings/SettingsCustomCodeScreen/Components/SettingsWebView.tsx`:
    they load the same controller but need no change. Their
    `initialReaderConfig` (`SettingsReaderWebView.tsx:249`,
    `SettingsWebView.tsx:260`) lacks `controllerPositions` and
    `controllerStartFaded`, and their settings may lack `tts`. Item 12b covers
    both cases.
*   Translated locale folders under `src/i18n/languages/*` other than `en`.

### Verification Plan

*   **Static checks**: `pnpm run check` (prettier, eslint, `tsc --noEmit`)
    at the end of every phase.
*   **Unit Tests**: `pnpm run test:rn` (all new and modified tests above).
    `pnpm run test:db` is unaffected.
*   **Strings**: running `pnpm run generate:string-types` on the final tree
    leaves `src/i18n/types/index.ts` unchanged.
*   **Manual (Android device or emulator)**:
    1.  Turn on "Remember position between chapters" in Floating button
        settings (off by default). With a plugin that ships its own
        `custom.js`, drag the controller and go to the next chapter. It stays
        in place with no visible jump. With the setting off, the same steps
        put it back at the default position, as today.
    2.  With the setting on, open a chapter from the drawer. The controller
        is at its default position.
    3.  With the setting on, rotate. Portrait and landscape keep separate
        positions. A size change without rotation only clamps.
    4.  Toggle battery/time in the bottom sheet. The controller does not move.
    5.  Turn fade on and start TTS. The controller fades after the delay and
        stays faded across auto-advance swaps and reloads. It returns on tap,
        on pause, and when TTS stops.
    6.  Turn Reduce animations on. The fade changes instantly.
    7.  Turn TalkBack on. The faded controller is focusable, and a double-tap
        expands it.
    8.  Turn both settings off. The controller looks and behaves as before,
        with two exceptions: a settings change no longer resets its dragged
        position, and it stays on screen after a resize.

--------------------------------------------------------------------------------

*Drafted with EGM*
