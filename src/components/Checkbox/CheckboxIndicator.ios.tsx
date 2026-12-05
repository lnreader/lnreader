import MaterialCommunityIcons from '@react-native-vector-icons/material-design-icons';

import type { CheckboxIndicatorProps } from './CheckboxIndicator';

const ICONS = {
  on: 'checkbox-marked',
  off: 'checkbox-blank-outline',
  indeterminate: 'minus-box',
} as const;

/** Compose is Android-only, so iOS draws MD3 glyphs */
const CheckboxIndicator = ({
  state,
  disabled,
  theme,
}: CheckboxIndicatorProps) => {
  let color = state === 'off' ? theme.onSurfaceVariant : theme.primary;
  if (disabled) color = theme.onSurfaceDisabled;
  return <MaterialCommunityIcons name={ICONS[state]} color={color} size={24} />;
};

export default CheckboxIndicator;
