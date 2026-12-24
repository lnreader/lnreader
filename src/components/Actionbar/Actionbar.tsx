import { useTheme } from '@hooks/persisted';
import React from 'react';
import {
  Dimensions,
  Pressable,
  StyleProp,
  StyleSheet,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialCommunityIcons from '@react-native-vector-icons/material-design-icons';
import { MaterialDesignIconName } from '@type/icon';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';

type Action = {
  icon: MaterialDesignIconName;
  onPress: () => void;
  accessibilityLabel?: string;
};

interface ActionbarProps {
  active: boolean;
  actions: Action[];
  viewStyle?: StyleProp<ViewStyle>;
}

export const Actionbar: React.FC<ActionbarProps> = ({
  active,
  actions,
  viewStyle,
}) => {
  const theme = useTheme();

  const { bottom } = useSafeAreaInsets();

  if (!active) {
    return null;
  }
  return (
    <Animated.View
      entering={SlideInDown.duration(150)}
      exiting={SlideOutDown.duration(150)}
      style={[
        styles.actionbarContainer,
        {
          backgroundColor: theme.surface2,
          minHeight: 80 + bottom,
          paddingBottom: bottom,
        },
        viewStyle,
      ]}
    >
      {actions.map(({ icon, onPress, accessibilityLabel }, id) => (
        <Pressable
          key={id}
          accessibilityLabel={accessibilityLabel}
          android_ripple={{
            radius: 50,
            color: theme.rippleColor,
            borderless: true,
          }}
          onPress={onPress}
        >
          <MaterialCommunityIcons
            name={icon}
            color={theme.onSurface}
            size={24}
          />
        </Pressable>
      ))}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  actionbarContainer: {
    alignItems: 'center',
    bottom: 0,
    elevation: 0,
    flexDirection: 'row',
    justifyContent: 'space-around',
    position: 'absolute',
    width: Dimensions.get('window').width,
  },
});
