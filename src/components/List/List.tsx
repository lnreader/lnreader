import React, { ReactElement, ReactNode } from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import MaterialIcon from '@react-native-vector-icons/material-design-icons';
import {
  Host,
  ListItem as ComposeListItem,
  Text as ComposeText,
} from '@expo/ui/jetpack-compose';

import { ThemeColors } from '@theme/types';
import { ListSlot, ListSlotContent } from './ListSlot';

const Section = ({ children }: { children: ReactNode }) => (
  <View style={styles.listSection}>{children}</View>
);

const SubHeader = ({
  children,
  theme,
}: {
  children: ReactNode;
  theme: ThemeColors;
}) => (
  <Text
    accessibilityRole="header"
    numberOfLines={1}
    style={[styles.subHeader, { color: theme.primary }]}
  >
    {children}
  </Text>
);

interface ItemProps {
  title: string;
  description?: string | null;
  /** Material Design Icons name shown in the leading slot. */
  icon?: string;
  /** Custom leading content (e.g. a logo); takes precedence over `icon`. */
  left?: ReactElement;
  /** Trailing content: an icon name or a custom element. */
  right?: ListSlotContent;
  onPress?: () => void;
  theme: ThemeColors;
  disabled?: boolean;
}

const Item: React.FC<ItemProps> = ({
  title,
  description,
  icon,
  left,
  right,
  onPress,
  theme,
  disabled,
}) => {
  const headlineColor = disabled ? theme.onSurfaceDisabled : theme.onSurface;
  const supportingColor = disabled
    ? theme.onSurfaceDisabled
    : theme.onSurfaceVariant;
  const iconColor = disabled ? theme.onSurfaceDisabled : theme.primary;
  const pressable = !!onPress && !disabled;
  const leading = left ?? icon;

  return (
    <Pressable
      accessibilityLabel={description ? `${title}, ${description}` : title}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={onPress ? { disabled: !!disabled } : undefined}
      android_ripple={pressable ? { color: theme.rippleColor } : undefined}
      disabled={!pressable}
      onPress={onPress}
    >
      {/* Display-only: the Pressable owns touch, ripple and accessibility.
          Compose's ListItem is a Surface that consumes every down, and Host
          then cancels the JS touch, so native touches must not reach it. The
          Compose semantics are hidden to avoid announcing the row twice. */}
      <View
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={description ? styles.twoLineItem : styles.oneLineItem}
      >
        <Host matchContents={{ vertical: true }}>
          <ComposeListItem
            colors={{
              // Transparent so the screen background and the Pressable
              // ripple behind the Compose view stay visible.
              containerColor: 'transparent',
              contentColor: headlineColor,
              supportingContentColor: supportingColor,
              leadingContentColor: iconColor,
              trailingContentColor: iconColor,
            }}
          >
            <ComposeListItem.HeadlineContent>
              <ComposeText
                color={headlineColor}
                style={{ typography: 'bodyLarge' }}
              >
                {title}
              </ComposeText>
            </ComposeListItem.HeadlineContent>
            {description ? (
              <ComposeListItem.SupportingContent>
                <ComposeText
                  color={supportingColor}
                  style={{ typography: 'bodyMedium' }}
                >
                  {description}
                </ComposeText>
              </ComposeListItem.SupportingContent>
            ) : null}
            {leading ? (
              <ComposeListItem.LeadingContent>
                <ListSlot content={leading} color={iconColor} />
              </ComposeListItem.LeadingContent>
            ) : null}
            {right ? (
              <ComposeListItem.TrailingContent>
                <ListSlot content={right} color={iconColor} />
              </ComposeListItem.TrailingContent>
            ) : null}
          </ComposeListItem>
        </Host>
      </View>
    </Pressable>
  );
};

const Divider = ({ theme }: { theme: ThemeColors }) => (
  <View style={[styles.divider, { backgroundColor: theme.outlineVariant }]} />
);

const InfoItem = ({
  title,
  theme,
  style,
}: {
  title: string;
  theme: ThemeColors;
  style?: StyleProp<ViewStyle>;
}) => (
  <View style={[styles.infoCtn, style]}>
    <MaterialIcon
      size={20}
      color={theme.primary}
      name={'information-outline'}
    />
    <Text style={[styles.infoMsg, { color: theme.onSurfaceVariant }]}>
      {title}
    </Text>
  </View>
);

interface ColorItemProps {
  title: string;
  /** Any React Native colour string; shown as the description and swatch. */
  color: string;
  theme: ThemeColors;
  onPress: () => void;
}

const ColorItem = ({ title, color, theme, onPress }: ColorItemProps) => (
  <Item
    title={title}
    description={color.toUpperCase()}
    right={
      <View
        style={[
          styles.colorSwatch,
          { backgroundColor: color, borderColor: theme.outlineVariant },
        ]}
      />
    }
    onPress={onPress}
    theme={theme}
  />
);

export default {
  Section,
  SubHeader,
  Item,
  Divider,
  InfoItem,
  ColorItem,
};

const styles = StyleSheet.create({
  colorSwatch: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    width: 24,
  },
  divider: {
    height: 1,
  },
  infoCtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  infoMsg: {
    fontSize: 12,
    marginTop: 12,
  },
  listSection: {
    flex: 1,
  },
  // Reserve the MD3 one/two-line heights so rows don't jump before Compose
  // measures; longer descriptions still grow the row.
  oneLineItem: {
    minHeight: 56,
  },
  // Matches the MD3 list subheader that react-native-paper rendered.
  subHeader: {
    fontSize: 14,
    letterSpacing: 0.25,
    lineHeight: 20,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  twoLineItem: {
    minHeight: 72,
  },
});
