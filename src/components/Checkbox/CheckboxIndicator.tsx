import { Host, TriStateCheckbox } from '@expo/ui/jetpack-compose';

import { ThemeColors } from '../../theme/types';

export interface CheckboxIndicatorProps {
  state: 'on' | 'off' | 'indeterminate';
  disabled?: boolean;
  theme: ThemeColors;
}

const CheckboxIndicator = ({
  state,
  disabled,
  theme,
}: CheckboxIndicatorProps) => (
  <Host matchContents>
    <TriStateCheckbox
      state={state}
      enabled={!disabled}
      colors={{
        checkedColor: theme.primary,
        uncheckedColor: theme.onSurfaceVariant,
        checkmarkColor: theme.onPrimary,
        disabledCheckedColor: theme.onSurfaceDisabled,
        disabledUncheckedColor: theme.onSurfaceDisabled,
        disabledIndeterminateColor: theme.onSurfaceDisabled,
      }}
    />
  </Host>
);

export default CheckboxIndicator;
