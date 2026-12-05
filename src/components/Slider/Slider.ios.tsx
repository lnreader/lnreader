import React from 'react';
import { View } from 'react-native';
import { Host, Slider as NativeSlider } from '@expo/ui/swift-ui';
import {
  accessibilityLabel as accessibilityLabelModifier,
  disabled as disabledModifier,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { useTheme } from '@hooks/persisted';
import type { SliderProps } from './Slider';
import { useSliderValue } from './useSliderValue';

/**
 * iOS uses a SwiftUI slider since Compose is Android-only
 * SwiftUI draws no stops, so showStops does nothing
 */
const Slider: React.FC<SliderProps> = ({
  value,
  min = 0,
  max = 1,
  step,
  disabled = false,
  accessibilityLabel,
  onValueChange,
  onSlidingComplete,
  style,
  testID = 'slider',
}) => {
  const theme = useTheme();
  const { safeMax, boundedValue, handleValueChange, handleSlidingComplete } =
    useSliderValue({
      value,
      min,
      max,
      step,
      onValueChange,
      onSlidingComplete,
    });

  return (
    <View testID={testID} style={style}>
      <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
        <NativeSlider
          value={boundedValue}
          min={min}
          max={safeMax}
          step={step && step > 0 ? step : undefined}
          modifiers={[
            tint(theme.primary),
            ...(disabled ? [disabledModifier()] : []),
            ...(accessibilityLabel
              ? [accessibilityLabelModifier(accessibilityLabel)]
              : []),
          ]}
          onValueChange={handleValueChange}
          onEditingChanged={isEditing => {
            if (!isEditing) handleSlidingComplete();
          }}
        />
      </Host>
    </View>
  );
};

export default React.memo(Slider);
