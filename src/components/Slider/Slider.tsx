import React from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { Host, Slider as NativeSlider } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, semantics } from '@expo/ui/jetpack-compose/modifiers';
import Color from 'color';

import { useTheme } from '@hooks/persisted';
import { useSliderValue } from './useSliderValue';

const TRANSPARENT = 'transparent';

export interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  showStops?: boolean;
  accessibilityLabel?: string;
  onValueChange?: (value: number) => void;
  onSlidingComplete?: (value: number) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const Slider: React.FC<SliderProps> = ({
  value,
  min = 0,
  max = 1,
  step,
  disabled = false,
  showStops = false,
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

  // Compose counts the stops between the endpoints, not the intervals.
  const steps =
    step && step > 0 ? Math.max(Math.round((safeMax - min) / step) - 1, 0) : 0;

  const disabledActiveColor = Color(theme.onSurface).alpha(0.38).string();
  const disabledInactiveColor = Color(theme.onSurface).alpha(0.12).string();

  return (
    <View testID={testID} style={style}>
      <Host matchContents={{ vertical: true }}>
        <NativeSlider
          value={boundedValue}
          min={min}
          max={safeMax}
          steps={steps}
          enabled={!disabled}
          colors={{
            thumbColor: theme.primary,
            activeTrackColor: theme.primary,
            inactiveTrackColor: theme.secondaryContainer,
            activeTickColor: showStops ? theme.onPrimary : TRANSPARENT,
            inactiveTickColor: showStops
              ? theme.onSecondaryContainer
              : TRANSPARENT,
            disabledThumbColor: disabledActiveColor,
            disabledActiveTrackColor: disabledActiveColor,
            disabledInactiveTrackColor: disabledInactiveColor,
            disabledActiveTickColor: showStops
              ? disabledInactiveColor
              : TRANSPARENT,
            disabledInactiveTickColor: showStops
              ? disabledActiveColor
              : TRANSPARENT,
          }}
          modifiers={[
            fillMaxWidth(),
            ...(accessibilityLabel
              ? [semantics({ contentDescription: accessibilityLabel })]
              : []),
          ]}
          onValueChange={handleValueChange}
          onValueChangeFinished={handleSlidingComplete}
        />
      </Host>
    </View>
  );
};

export default React.memo(Slider);
