import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Portal, Modal } from 'react-native-paper';
import { Button } from '@components';
import { useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';

export const LANGUAGES = [
  { label: 'English', code: 'en' },
  ...[
    { label: 'Arabic', code: 'ar' },
    { label: 'Spanish', code: 'es' },
    { label: 'French', code: 'fr' },
    { label: 'German', code: 'de' },
    { label: 'Russian', code: 'ru' },
    { label: 'Portuguese', code: 'pt' },
    { label: 'Chinese', code: 'zh' },
    { label: 'Japanese', code: 'ja' },
    { label: 'Korean', code: 'ko' },
    { label: 'Italian', code: 'it' },
    { label: 'Vietnamese', code: 'vi' },
    { label: 'Turkish', code: 'tr' },
    { label: 'Indonesian', code: 'id' },
    { label: 'Polish', code: 'pl' },
    { label: 'Dutch', code: 'nl' },
  ].sort((a, b) => a.label.localeCompare(b.label)),
];

export const COLOR_PRESETS = [
  'inherit', // Origin / Inherit color
  '#6b7280', // Default Gray
  '#4b5563', // Dark Gray
  '#9ca3af', // Light Gray
  '#475569', // Slate
  '#3b82f6', // Muted Blue
  '#10b981', // Muted Green
  '#ef4444', // Muted Red
  '#f59e0b', // Muted Yellow
];

interface LanguagePickerModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSelect: (code: string) => void;
  currentLanguage: string;
}

export const LanguagePickerModal: React.FC<LanguagePickerModalProps> = ({
  visible,
  onDismiss,
  onSelect,
  currentLanguage,
}) => {
  const theme = useTheme();

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[
          styles.modalContent,
          { backgroundColor: theme.surface },
        ]}
      >
        <Text style={[styles.modalTitle, { color: theme.onSurface }]}>
          {getString('translation.selectTargetLanguage')}
        </Text>
        <ScrollView style={styles.languageList}>
          {LANGUAGES.map(lang => (
            <TouchableOpacity
              key={lang.code}
              style={[
                styles.languageItem,
                currentLanguage === lang.code && {
                  backgroundColor: theme.surfaceVariant,
                },
              ]}
              onPress={() => {
                onSelect(lang.code);
                onDismiss();
              }}
            >
              <Text
                style={[styles.languageItemText, { color: theme.onSurface }]}
              >
                {lang.label} ({lang.code.toUpperCase()})
              </Text>
              {currentLanguage === lang.code && (
                <Text style={[styles.checkIcon, { color: theme.primary }]}>
                  ✓
                </Text>
              )}
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Button
          title={getString('common.cancel')}
          mode="outlined"
          onPress={onDismiss}
          style={styles.cancelButton}
        />
      </Modal>
    </Portal>
  );
};

const styles = StyleSheet.create({
  modalContent: {
    margin: 20,
    borderRadius: 8,
    padding: 20,
    maxHeight: '80%',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 12,
  },
  languageList: {
    maxHeight: 350,
    marginTop: 8,
  },
  languageItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 4,
    marginBottom: 4,
  },
  languageItemText: {
    fontSize: 16,
  },
  cancelButton: {
    marginTop: 16,
  },
  checkIcon: {
    fontSize: 16,
  },
});
