import React from 'react';
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { ThemeColors } from '@theme/types';
import ListItemContent from '../List/ListItemContent';
import Switch from './Switch';

interface SwitchItemProps {
  value: boolean;
  label: string;
  description?: string;
  /** Material Design Icons name shown in the leading slot. */
  icon?: string;
  descriptionNumberOfLines?: number;
  onPress: () => void;
  onLongPress?: () => void;
  theme: ThemeColors;
  style?: StyleProp<ViewStyle>;
}

const SwitchItem: React.FC<SwitchItemProps> = ({
  label,
  description,
  icon,
  descriptionNumberOfLines,
  onPress,
  onLongPress,
  theme,
  value,
  style,
}) => (
  <Pressable
    accessibilityLabel={label}
    accessibilityHint={description}
    accessibilityRole="switch"
    accessibilityState={{ checked: value }}
    style={style}
    onPress={onPress}
    onLongPress={onLongPress}
  >
    <View
      accessibilityElementsHidden
      pointerEvents="none"
      style={description ? styles.twoLineItem : styles.oneLineItem}
    >
      <ListItemContent
        title={label}
        description={description}
        descriptionNumberOfLines={descriptionNumberOfLines}
        leading={icon}
        trailing={<Switch accessible={false} value={value} />}
        headlineColor={theme.onSurface}
        supportingColor={theme.onSurfaceVariant}
        iconColor={theme.primary}
      />
    </View>
  </Pressable>
);

export default SwitchItem;

const styles = StyleSheet.create({
  oneLineItem: {
    minHeight: 56,
  },
  twoLineItem: {
    minHeight: 72,
  },
});
