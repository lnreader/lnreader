import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { List, SwitchItem } from '@components';
import { useTheme, useTranslateSettings } from '@hooks/persisted';
import { getString } from '@i18n/translations';

export function DownloadNextTranslation() {
  const theme = useTheme();
  const { downloadNextTranslation = false, setTranslateSettings } =
    useTranslateSettings();
  return (
    <SwitchItem
      theme={theme}
      label={getString('translation.downloadNext')}
      description={getString('translation.downloadNextHint')}
      value={downloadNextTranslation}
      onPress={() =>
        setTranslateSettings({
          downloadNextTranslation: !downloadNextTranslation,
        })
      }
    />
  );
}

export function TranslationLayout() {
  const theme = useTheme();
  const { translateMode, setTranslateSettings } = useTranslateSettings();
  return (
    <View style={styles.section}>
      <Text style={[styles.label, { color: theme.onSurface }]}>
        {getString('translation.translationMode')}
      </Text>
      <View style={styles.options}>
        {(['dual', 'translated'] as const).map(mode => {
          const selected = translateMode === mode;
          return (
            <TouchableOpacity
              key={mode}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              style={[
                styles.option,
                {
                  borderColor: selected ? theme.primary : theme.outline,
                  backgroundColor: selected ? theme.primary : theme.surface,
                },
              ]}
              onPress={() => setTranslateSettings({ translateMode: mode })}
            >
              <Text
                style={[
                  styles.optionLabel,
                  { color: selected ? theme.onPrimary : theme.onSurface },
                ]}
              >
                {mode === 'dual'
                  ? getString('translation.dualText')
                  : getString('translation.translatedOnly')}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export function MatchReaderStyle() {
  const theme = useTheme();
  const settings = useTranslateSettings();
  const matches =
    settings.translateColor === 'inherit' &&
    settings.translateTextAlign === 'origin' &&
    !settings.translateItalic &&
    !settings.translateUnderline;
  return (
    <List.Item
      theme={theme}
      title={getString('translation.matchReader')}
      description={getString('translation.matchReaderHint')}
      disabled={matches}
      onPress={() =>
        settings.setTranslateSettings({
          translateColor: 'inherit',
          translateTextAlign: 'origin',
          translateItalic: false,
          translateUnderline: false,
        })
      }
    />
  );
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  label: { fontSize: 16 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: {
    flexGrow: 1,
    maxWidth: '100%',
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 24,
    justifyContent: 'center',
  },
  optionLabel: { fontWeight: '500', textAlign: 'center' },
});
