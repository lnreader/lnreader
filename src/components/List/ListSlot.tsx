import { ComponentProps, ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import MaterialIcon from '@react-native-vector-icons/material-design-icons';
import { RNHostView } from '@expo/ui/jetpack-compose';

type MaterialDesignIconName = ComponentProps<typeof MaterialIcon>['name'];

/** A Material Design Icons name, or any React Native element. */
export type ListSlotContent = string | ReactElement;

// Hosts React Native content inside a Compose ListItem slot. Compose's Icon
// only takes vector drawables, so the Material Design Icons glyphs used
// across the app, tracker logos and colour swatches render as RN views.
const ListSlotView = ({ children }: { children: ReactElement }) => (
  <RNHostView matchContents>
    <View style={styles.slot}>{children}</View>
  </RNHostView>
);

export const ListSlot = ({
  content,
  color,
}: {
  content: ListSlotContent;
  color: string;
}) => (
  <ListSlotView>
    {typeof content === 'string' ? (
      <MaterialIcon
        color={color}
        name={content as MaterialDesignIconName}
        size={24}
      />
    ) : (
      content
    )}
  </ListSlotView>
);

const styles = StyleSheet.create({
  slot: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 24,
    minWidth: 24,
  },
});
