import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MaterialIcon from '@react-native-vector-icons/material-design-icons';

import type { ListSlotContent } from './ListSlot';
import type { ListItemContentProps } from './ListItemContent';

type MaterialDesignIconName = ComponentProps<typeof MaterialIcon>['name'];

const Slot = ({
  content,
  color,
}: {
  content: ListSlotContent;
  color: string;
}) => (
  <View style={styles.slot}>
    {typeof content === 'string' ? (
      <MaterialIcon
        color={color}
        name={content as MaterialDesignIconName}
        size={24}
      />
    ) : (
      content
    )}
  </View>
);

/**
 * Compose is Android-only, so iOS builds the MD3 list item in RN
 * 16pt start, 24pt end, 16pt gaps, bodyLarge over bodyMedium
 */
const ListItemContent = ({
  title,
  description,
  leading,
  trailing,
  headlineColor,
  supportingColor,
  iconColor,
  descriptionNumberOfLines,
}: ListItemContentProps) => (
  <View style={styles.row}>
    {leading ? <Slot content={leading} color={iconColor} /> : null}
    <View style={styles.text}>
      <Text style={[styles.headline, { color: headlineColor }]}>{title}</Text>
      {description ? (
        <Text
          numberOfLines={descriptionNumberOfLines}
          style={[styles.supporting, { color: supportingColor }]}
        >
          {description}
        </Text>
      ) : null}
    </View>
    {trailing ? <Slot content={trailing} color={iconColor} /> : null}
  </View>
);

export default ListItemContent;

const styles = StyleSheet.create({
  headline: {
    fontSize: 16,
    letterSpacing: 0.5,
    lineHeight: 24,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    flexGrow: 1,
    gap: 16,
    paddingEnd: 24,
    paddingStart: 16,
    paddingVertical: 8,
  },
  slot: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 24,
    minWidth: 24,
  },
  supporting: {
    fontSize: 14,
    letterSpacing: 0.25,
    lineHeight: 20,
  },
  text: {
    flex: 1,
    justifyContent: 'center',
  },
});
