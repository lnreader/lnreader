import React from 'react';
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  Switch as NativeSwitch,
  View,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '@hooks/persisted';

interface SwitchProps {
  accessible?: boolean;
  accessibilityLabel?: string;
  containerStyle?: StyleProp<ViewStyle>;
  value: boolean;
  onValueChange?: () => void;
  style?: StyleProp<ViewStyle>;
}

/** A themed UISwitch, Android uses Compose's MD3 switch */
const Switch = ({
  accessible = true,
  accessibilityLabel,
  containerStyle,
  value,
  onValueChange,
  style,
}: SwitchProps) => {
  const theme = useTheme();

  return (
    <Pressable
      accessible={accessible}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessible ? 'switch' : undefined}
      accessibilityState={accessible ? { checked: value } : undefined}
      style={containerStyle}
      onPress={onValueChange}
    >
      {/* Display-only, the Pressable handles touch and accessibility */}
      <View
        accessibilityElementsHidden
        pointerEvents="none"
        style={[styles.track, style]}
      >
        <NativeSwitch
          value={value}
          trackColor={{ false: theme.surfaceVariant, true: theme.primary }}
          ios_backgroundColor={theme.surfaceVariant}
        />
      </View>
    </Pressable>
  );
};

export default React.memo(Switch);

const styles = StyleSheet.create({
  track: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    minWidth: 52,
  },
});
