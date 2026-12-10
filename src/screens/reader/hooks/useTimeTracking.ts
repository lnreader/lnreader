import { useCallback, useEffect, useRef } from 'react';
import { AppState, AppStateStatus } from 'react-native';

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
  const isTTSReadingRef = useRef(false);
  const focusedRef = useRef(focused);

  /** Increases the time spent on the current chapter since the last user interaction, capped at the inactivity timeout */
  const flushElapsedTime = useCallback(() => {
    // Like time in the background, covered time counts only while TTS reads.
    const enabled =
      turnedOn &&
      !incognitoMode &&
      (focusedRef.current || isTTSReadingRef.current);
    if (!enabled) {
      return;
    }
    // A gap longer than the inactivity timeout counts only up to the timeout:
    // the reader was most likely still on the page for that long, but not
    // for the rest. TTS keeps the whole gap since it reads on its own.
    let elapsed = Date.now() - lastUserInteractionRef.current;
    if (inactivityTimeoutMs !== undefined && !isTTSReadingRef.current) {
      elapsed = Math.min(elapsed, inactivityTimeoutMs);
    }
    if (elapsed > 0) {
      increaseTimeSpent(chapterId, elapsed);
    }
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

  // Flush the elapsed time when the app goes in the background
  useEffect(() => {
    let appState = AppState.currentState;
    const handleChange = (nextState: AppStateStatus) => {
      if (appState === 'active' && nextState.match(/inactive|background/)) {
        // Save the elapsed time when the app goes in the background
        flushElapsedTime();
        lastUserInteractionRef.current = Date.now();
      } else if (
        appState?.match(/inactive|background/) &&
        nextState === 'active'
      ) {
        // Reset the start timestamp when the app comes back and the TTS isn't on
        if (!isTTSReadingRef.current) {
          lastUserInteractionRef.current = Date.now();
        } else {
          // If TTS is on, we want to count the time spent in the background as well
          flushElapsedTime();
          lastUserInteractionRef.current = Date.now();
        }
      }
      appState = nextState;
    };
    const sub = AppState.addEventListener('change', handleChange);
    return () => sub.remove();
  }, [flushElapsedTime]);

  // Flush the elapsed time when another screen covers the reader or goes away
  useEffect(() => {
    if (focusedRef.current === focused) {
      return;
    }
    flushElapsedTime();
    focusedRef.current = focused;
    lastUserInteractionRef.current = Date.now();
  }, [focused, flushElapsedTime]);

  // Flush the elapsed time when the chapter changes
  useEffect(() => {
    lastUserInteractionRef.current = Date.now();
    return () => {
      flushElapsedTime();
    };
  }, [chapterId, flushElapsedTime]);
  return { onUserInteraction, isTTSReadingRef };
}
