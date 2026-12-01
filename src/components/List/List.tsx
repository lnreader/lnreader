import React, { ComponentProps, ReactNode } from 'react';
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
  RNHostView,
  Text as ComposeText,
} from '@expo/ui/jetpack-compose';

import { List as PaperList, Divider as PaperDivider } from 'react-native-paper';
import { ThemeColors } from '../../theme/types';
import { ColorInstance } from 'color';

type MaterialDesignIconName = ComponentProps<typeof MaterialIcon>['name'];

interface ListItemProps {
  title: string;
  description?: string | null;
  icon?: string;
  onPress?: () => void;
  theme: ThemeColors;
  disabled?: boolean;
  right?: string;
}

const Section = ({ children }: { children: ReactNode }) => (
  <PaperList.Section style={styles.listSection}>{children}</PaperList.Section>
);

const SubHeader = ({
  children,
  theme,
}: {
  children: ReactNode;
  theme: ThemeColors;
}) => (
  <PaperList.Subheader style={{ color: theme.primary }}>
    {children}
  </PaperList.Subheader>
);

const Item: React.FC<ListItemProps> = ({
  title,
  description,
  icon,
  onPress,
  theme,
  disabled,
  right,
}) => {
  const headlineColor = disabled ? theme.onSurfaceDisabled : theme.onSurface;
  const supportingColor = disabled
    ? theme.onSurfaceDisabled
    : theme.onSurfaceVariant;
  const iconColor = disabled ? theme.onSurfaceDisabled : theme.primary;
  const pressable = !!onPress && !disabled;

  return (
    <Pressable
      accessibilityLabel={description ? `${title}, ${description}` : title}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={onPress ? { disabled: !!disabled } : undefined}
      android_ripple={pressable ? { color: theme.rippleColor } : undefined}
      disabled={!pressable}
      onPress={onPress}
    >
      {/* Display-only: the Pressable owns touch, ripple and accessibility, so
          the Compose semantics are hidden to avoid announcing the row twice. */}
      <View
        importantForAccessibility="no-hide-descendants"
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
            {icon ? (
              <ComposeListItem.LeadingContent>
                <ListIcon icon={icon} color={iconColor} />
              </ComposeListItem.LeadingContent>
            ) : null}
            {right ? (
              <ComposeListItem.TrailingContent>
                <ListIcon icon={right} color={iconColor} />
              </ComposeListItem.TrailingContent>
            ) : null}
          </ComposeListItem>
        </Host>
      </View>
    </Pressable>
  );
};

// Compose's Icon only takes vector drawables, so the Material Design Icons
// glyphs used across the app are hosted as React Native views.
const ListIcon = ({ icon, color }: { icon: string; color: string }) => (
  <RNHostView matchContents>
    <View style={styles.listIcon}>
      <MaterialIcon
        color={color}
        name={icon as MaterialDesignIconName}
        size={24}
      />
    </View>
  </RNHostView>
);

const Divider = ({ theme }: { theme: ThemeColors }) => (
  <PaperDivider
    style={[styles.divider, { backgroundColor: theme.outlineVariant }]}
  />
);

const InfoItem = ({
  title,
  theme,
  style,
}: {
  title: string;
  icon?: string;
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

const Icon = ({ icon, theme }: { icon: string; theme: ThemeColors }) => (
  <PaperList.Icon color={theme.primary} icon={icon} style={styles.margin0} />
);

interface ColorItemProps {
  title: string;
  color: ColorInstance;
  theme: ThemeColors;
  onPress: () => void;
}

const ColorItem = ({ title, color, theme, onPress }: ColorItemProps) => (
  <Pressable
    style={styles.pressable}
    android_ripple={{ color: theme.rippleColor }}
    onPress={onPress}
  >
    <View>
      <Text style={[{ color: theme.onSurface }, styles.fontSize16]}>
        {title}
      </Text>
      <Text style={{ color: theme.onSurfaceVariant }}>
        {color.rgb().toString().toUpperCase()}
      </Text>
    </View>
    <View
      style={[
        {
          backgroundColor: color.hex(),
        },
        styles.descriptionView,
      ]}
    />
  </Pressable>
);

export default {
  Section,
  SubHeader,
  Item,
  Divider,
  InfoItem,
  Icon,
  ColorItem,
};

const styles = StyleSheet.create({
  margin0: { margin: 0 },
  fontSize16: {
    fontSize: 16,
  },
  descriptionView: {
    height: 24,
    width: 24,
    borderRadius: 50,
    marginEnd: 16,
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
  listIcon: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  // Reserve the MD3 one/two-line heights so rows don't jump before Compose
  // measures; longer descriptions still grow the row.
  oneLineItem: {
    minHeight: 56,
  },
  twoLineItem: {
    minHeight: 72,
  },
  listSection: {
    flex: 1,
    marginVertical: 0,
  },
  pressable: {
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
