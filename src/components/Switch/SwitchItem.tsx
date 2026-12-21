import React from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import {
  Host,
  ListItem,
  Switch as NativeSwitch,
  Text,
} from '@expo/ui/jetpack-compose';
import { ThemeColors } from '@theme/types';
import { getSwitchColors } from './Switch';
import { ListSlot } from '../List/ListSlot';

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
    android_ripple={{ color: theme.rippleColor }}
    style={style}
    onPress={onPress}
    onLongPress={onLongPress}
  >
    {/* Display-only: the Pressable owns touch, long press, ripple and
        accessibility. Compose's ListItem is a Surface that consumes every
        down, and Host then cancels the JS touch, so native touches must not
        reach it; this also stops the switch toggling on its own. */}
    <View
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={description ? styles.twoLineItem : styles.oneLineItem}
    >
      <Host matchContents={{ vertical: true }}>
        <ListItem
          colors={{
            // Transparent so the screen background and the Pressable ripple
            // behind the Compose view stay visible.
            containerColor: 'transparent',
            contentColor: theme.onSurface,
            supportingContentColor: theme.onSurfaceVariant,
            leadingContentColor: theme.primary,
          }}
        >
          <ListItem.HeadlineContent>
            <Text
              color={theme.onSurface}
              style={{ typography: 'bodyLarge', letterSpacing: 0 }}
            >
              {label}
            </Text>
          </ListItem.HeadlineContent>
          {description ? (
            <ListItem.SupportingContent>
              <Text
                color={theme.onSurfaceVariant}
                maxLines={descriptionNumberOfLines}
                overflow={descriptionNumberOfLines ? 'ellipsis' : undefined}
                style={{ typography: 'bodyMedium', letterSpacing: 0 }}
              >
                {description}
              </Text>
            </ListItem.SupportingContent>
          ) : null}
          {icon ? (
            <ListItem.LeadingContent>
              <ListSlot content={icon} color={theme.primary} />
            </ListItem.LeadingContent>
          ) : null}
          <ListItem.TrailingContent>
            <NativeSwitch value={value} colors={getSwitchColors(theme)} />
          </ListItem.TrailingContent>
        </ListItem>
      </Host>
    </View>
  </Pressable>
);

export default SwitchItem;

const styles = StyleSheet.create({
  // Reserve the MD3 one/two-line heights so rows don't jump before Compose
  // measures; longer descriptions still grow the row.
  oneLineItem: {
    minHeight: 56,
  },
  twoLineItem: {
    minHeight: 72,
  },
});
