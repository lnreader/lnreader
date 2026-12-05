import { useCallback, useEffect, useRef } from 'react';

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

const decimalPlaces = (value: number) => {
  const [, decimals = ''] = value.toString().split('.');
  return decimals.length;
};

interface Options {
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange?: (value: number) => void;
  onSlidingComplete?: (value: number) => void;
}

/**
 * Shared value handling for both native sliders
 * Clamps, snaps to the step grid, reports each value once
 */
export const useSliderValue = ({
  value,
  min,
  max,
  step,
  onValueChange,
  onSlidingComplete,
}: Options) => {
  const safeMax = max > min ? max : min + 1;
  const boundedValue = clamp(value, min, safeMax);
  const lastValue = useRef(boundedValue);

  // Native sliders report floats like 1.4000001, so snap them
  const normalizeValue = useCallback(
    (nextValue: number) => {
      const steppedValue = step
        ? min + Math.round((nextValue - min) / step) * step
        : nextValue;
      const precision = step ? decimalPlaces(step) : 6;
      return Number(clamp(steppedValue, min, safeMax).toFixed(precision));
    },
    [min, safeMax, step],
  );

  const handleValueChange = useCallback(
    (nextValue: number) => {
      const normalized = normalizeValue(nextValue);
      if (normalized === lastValue.current) return;
      lastValue.current = normalized;
      onValueChange?.(normalized);
    },
    [normalizeValue, onValueChange],
  );

  const handleSlidingComplete = useCallback(() => {
    onSlidingComplete?.(lastValue.current);
  }, [onSlidingComplete]);

  useEffect(() => {
    lastValue.current = boundedValue;
  }, [boundedValue]);

  return { safeMax, boundedValue, handleValueChange, handleSlidingComplete };
};
