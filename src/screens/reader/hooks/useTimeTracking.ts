import { useCallback, useEffect, useRef } from 'react';
import { AppState, AppStateStatus } from 'react-native';

/** How often the time read so far is saved while the reader stays open. */
export const TIME_SAVE_INTERVAL_MS = 60 * 1000;

/**
 * Starts tracking time spent on the chapter and returns a callback to be called on user interaction (to prevent the inactivity timeout from being triggered).
 * `focused` is false while another screen covers the reader.
 */
export default function useTimeTracking(
  chapterId: number,
  incognitoMode: boolean,
  inactivityTimeoutMs: number | undefined,
  turnedOn: boolean,
  increaseTimeSpent: (chapterId: number, elapsed: number) => void,
  focused = true,
) {
  // oxlint-disable-next-line react/purity
  const lastUserInteractionRef = useRef(Date.now());
  /** Everything before this moment is already saved or deliberately skipped. */
  // oxlint-disable-next-line react/purity
  const countedUntilRef = useRef(Date.now());
  const isTTSReadingRef = useRef(false);
  const focusedRef = useRef(focused);

  /** Starts a fresh stretch: nothing before now will be counted. */
  const resetClock = useCallback(() => {
    lastUserInteractionRef.current = Date.now();
    countedUntilRef.current = Date.now();
  }, []);

  /**
   * Saves the time since it was last saved. Time more than the inactivity
   * timeout after the last interaction is not counted: the reader was most
   * likely still on the page for that long, but not for the rest. TTS keeps
   * counting since it reads on its own.
   */
  const flushElapsedTime = useCallback(() => {
    const now = Date.now();
    // Like time in the background, covered time counts only while TTS reads.
    const enabled =
      turnedOn &&
      !incognitoMode &&
      (focusedRef.current || isTTSReadingRef.current);
    if (enabled) {
      let end = now;
      if (inactivityTimeoutMs !== undefined && !isTTSReadingRef.current) {
        end = Math.min(
          now,
          lastUserInteractionRef.current + inactivityTimeoutMs,
        );
      }
      const elapsed = end - countedUntilRef.current;
      if (elapsed > 0) {
        increaseTimeSpent(chapterId, elapsed);
      }
    }
    countedUntilRef.current = now;
  }, [
    chapterId,
    incognitoMode,
    inactivityTimeoutMs,
    turnedOn,
    increaseTimeSpent,
  ]);

  const onUserInteraction = useCallback(() => {
    flushElapsedTime();
    lastUserInteractionRef.current = Date.now();
  }, [flushElapsedTime]);

  // Save the time read so far at a steady pace, so a killed app loses at most a minute
  useEffect(() => {
    if (!turnedOn || incognitoMode) {
      return;
    }
    const id = setInterval(() => {
      if (AppState.currentState === 'active' || isTTSReadingRef.current) {
        flushElapsedTime();
      } else {
        // Time in the background is not counted; the app handler resets the clock.
        countedUntilRef.current = Date.now();
      }
    }, TIME_SAVE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [turnedOn, incognitoMode, flushElapsedTime]);

  // Flush the elapsed time when the app goes in the background
  useEffect(() => {
    let appState = AppState.currentState;
    const handleChange = (nextState: AppStateStatus) => {
      if (appState === 'active' && nextState.match(/inactive|background/)) {
        // Save the elapsed time when the app goes in the background
        flushElapsedTime();
        resetClock();
      } else if (
        appState?.match(/inactive|background/) &&
        nextState === 'active'
      ) {
        // Reset the start timestamp when the app comes back and the TTS isn't on
        if (!isTTSReadingRef.current) {
          resetClock();
        } else {
          // If TTS is on, we want to count the time spent in the background as well
          flushElapsedTime();
          resetClock();
        }
      }
      appState = nextState;
    };
    const sub = AppState.addEventListener('change', handleChange);
    return () => sub.remove();
  }, [flushElapsedTime, resetClock]);

  // Flush the elapsed time when another screen covers the reader or goes away
  useEffect(() => {
    if (focusedRef.current === focused) {
      return;
    }
    flushElapsedTime();
    focusedRef.current = focused;
    resetClock();
  }, [focused, flushElapsedTime, resetClock]);

  // Flush the elapsed time when the chapter changes
  useEffect(() => {
    resetClock();
    return () => {
      flushElapsedTime();
    };
  }, [chapterId, flushElapsedTime, resetClock]);
  return { onUserInteraction, isTTSReadingRef };
}
