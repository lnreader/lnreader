import React, { useState, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Text,
  ScrollView,
  type ScrollViewInstance,
  TouchableOpacity,
} from 'react-native';
import { useTheme, useTranslateSettings } from '@hooks/persisted';
import { List, Button, SwitchItem } from '@components/index';
import { Portal, Modal } from 'react-native-paper';
import { ToggleButton } from '@components/Common/ToggleButton';
import {
  clearTranslationCache,
  clearChapterTranslationCache,
} from '@services/translate/translationCache';
import { getString } from '@i18n/translations';
import { showToast } from '@utils/showToast';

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

interface TranslateTabProps {
  scrollRef: React.Ref<ScrollViewInstance>;
  novel: { id: number; pluginId: string };
  chapterId?: number;
  getChapter: () => void;
}

const TranslateTab: React.FC<TranslateTabProps> = ({
  novel,
  chapterId,
  getChapter,
  scrollRef,
}) => {
  const theme = useTheme();
  const {
    translateEnabled,
    translateMode,
    searchScope = 'both',
    speechScope = 'both',
    translateTargetLanguage,
    translateColor,
    translateItalic,
    translateUnderline,
    translateTextAlign,
    setTranslateSettings,
  } = useTranslateSettings();
  // chapter can be undefined before the context fully populates (context default is {}).

  const [languageModalVisible, setLanguageModalVisible] = useState(false);

  const getLanguageLabel = useCallback((code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    return lang ? lang.label : code.toUpperCase();
  }, []);

  return (
    <>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.contentContainer}
      >
        <View style={styles.section}>
          <List.SubHeader theme={theme}>
            {getString('translation.googleTranslate')}
          </List.SubHeader>

          <SwitchItem
            label={getString('translation.enableTranslation')}
            value={translateEnabled}
            onPress={() =>
              setTranslateSettings({ translateEnabled: !translateEnabled })
            }
            theme={theme}
          />

          {translateEnabled && (
            <>
              <TouchableOpacity
                style={styles.settingItem}
                onPress={() => setLanguageModalVisible(true)}
              >
                <Text style={[styles.label, { color: theme.onSurface }]}>
                  {getString('translation.targetLanguage')}
                </Text>
                <Text style={[styles.value, { color: theme.onSurfaceVariant }]}>
                  {getLanguageLabel(translateTargetLanguage)}
                </Text>
              </TouchableOpacity>

              <View style={styles.segmentedRow}>
                <Text style={[styles.label, { color: theme.onSurface }]}>
                  {getString('translation.translationMode')}
                </Text>
                <View style={styles.modesContainer}>
                  <TouchableOpacity
                    style={[
                      styles.modeButton,
                      { borderColor: theme.outline },
                      translateMode === 'dual' && {
                        backgroundColor: theme.primary,
                        borderColor: theme.primary,
                      },
                    ]}
                    onPress={() =>
                      setTranslateSettings({ translateMode: 'dual' })
                    }
                  >
                    <Text
                      style={[
                        styles.modeButtonText,
                        {
                          color:
                            translateMode === 'dual'
                              ? theme.onPrimary
                              : theme.onSurface,
                        },
                      ]}
                    >
                      {getString('translation.dualText')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.modeButton,
                      { borderColor: theme.outline },
                      translateMode === 'translated' && {
                        backgroundColor: theme.primary,
                        borderColor: theme.primary,
                      },
                    ]}
                    onPress={() =>
                      setTranslateSettings({ translateMode: 'translated' })
                    }
                  >
                    <Text
                      style={[
                        styles.modeButtonText,
                        {
                          color:
                            translateMode === 'translated'
                              ? theme.onPrimary
                              : theme.onSurface,
                        },
                      ]}
                    >
                      {getString('translation.translatedOnly')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.segmentedRowNoPadding}>
                <Text style={[styles.label, { color: theme.onSurface }]}>
                  {getString('readerScreen.bottomSheet.textAlign')}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.modesContainerScrollable}
                >
                  <ToggleButton
                    selected={translateTextAlign === 'origin'}
                    icon="format-clear"
                    theme={theme}
                    onPress={() =>
                      setTranslateSettings({ translateTextAlign: 'origin' })
                    }
                  />
                  <ToggleButton
                    selected={translateTextAlign === 'left'}
                    icon="format-align-left"
                    theme={theme}
                    onPress={() =>
                      setTranslateSettings({ translateTextAlign: 'left' })
                    }
                  />
                  <ToggleButton
                    selected={translateTextAlign === 'center'}
                    icon="format-align-center"
                    theme={theme}
                    onPress={() =>
                      setTranslateSettings({ translateTextAlign: 'center' })
                    }
                  />
                  <ToggleButton
                    selected={translateTextAlign === 'right'}
                    icon="format-align-right"
                    theme={theme}
                    onPress={() =>
                      setTranslateSettings({ translateTextAlign: 'right' })
                    }
                  />
                  <ToggleButton
                    selected={translateTextAlign === 'justify'}
                    icon="format-align-justify"
                    theme={theme}
                    onPress={() =>
                      setTranslateSettings({ translateTextAlign: 'justify' })
                    }
                  />
                </ScrollView>
              </View>

              {translateMode === 'dual' && (
                <>
                  {(['searchScope', 'speechScope'] as const).map(key => (
                    <View key={key} style={styles.scopeSection}>
                      <Text style={[styles.label, { color: theme.onSurface }]}>
                        {getString(`translation.${key}`)}
                      </Text>
                      <View style={styles.scopeOptions}>
                        {(['both', 'original', 'translation'] as const).map(
                          scope => {
                            const selected =
                              (key === 'searchScope'
                                ? searchScope
                                : speechScope) === scope;
                            return (
                              <TouchableOpacity
                                key={scope}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: selected }}
                                onPress={() =>
                                  setTranslateSettings({ [key]: scope })
                                }
                                style={[
                                  styles.modeButton,
                                  {
                                    marginLeft: 0,
                                    borderColor: theme.outline,
                                    backgroundColor: selected
                                      ? theme.primary
                                      : theme.surface,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.modeButtonText,
                                    {
                                      color: selected
                                        ? theme.onPrimary
                                        : theme.onSurface,
                                    },
                                  ]}
                                >
                                  {getString(
                                    scope === 'translation'
                                      ? 'translation.translated'
                                      : `translation.${scope}`,
                                  )}
                                </Text>
                              </TouchableOpacity>
                            );
                          },
                        )}
                      </View>
                    </View>
                  ))}
                  <List.SubHeader theme={theme}>
                    {getString('translation.translationTypography')}
                  </List.SubHeader>

                  <SwitchItem
                    label={getString('translation.italicText')}
                    value={translateItalic}
                    onPress={() =>
                      setTranslateSettings({
                        translateItalic: !translateItalic,
                      })
                    }
                    theme={theme}
                  />

                  <SwitchItem
                    label={getString('translation.underlinedText')}
                    value={translateUnderline}
                    onPress={() =>
                      setTranslateSettings({
                        translateUnderline: !translateUnderline,
                      })
                    }
                    theme={theme}
                  />

                  <View style={styles.colorRow}>
                    <Text
                      style={[styles.colorLabel, { color: theme.onSurface }]}
                    >
                      {getString('translation.textColor')}
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.colorList}
                    >
                      {COLOR_PRESETS.map(color => (
                        <TouchableOpacity
                          key={color}
                          style={[
                            styles.colorButton,
                            color !== 'inherit' && { backgroundColor: color },
                            translateColor === color &&
                              styles.colorButtonActive,
                            translateColor === color && {
                              borderColor: theme.primary,
                            },
                            color === 'inherit' && styles.colorButtonInherit,
                          ]}
                          onPress={() =>
                            setTranslateSettings({ translateColor: color })
                          }
                        >
                          {color === 'inherit' && (
                            <Text
                              style={[
                                styles.colorButtonLabel,
                                { color: theme.onSurfaceVariant },
                              ]}
                            >
                              Org
                            </Text>
                          )}
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                </>
              )}
            </>
          )}

          <List.SubHeader theme={theme}>
            {getString('translation.advanced')}
          </List.SubHeader>
          <TouchableOpacity
            style={[
              styles.settingItem,
              !chapterId && styles.settingItemDisabled,
            ]}
            disabled={!chapterId}
            onPress={async () => {
              try {
                await clearChapterTranslationCache({
                  novelId: novel.id,
                  pluginId: novel.pluginId,
                  chapterId: chapterId!,
                });
                getChapter();
                showToast(getString('translation.clearChapterTranslation'));
              } catch {
                showToast(getString('translation.clearFailed'));
              }
            }}
          >
            <Text style={[styles.label, { color: theme.onSurface }]}>
              {getString('translation.clearChapterTranslation')}
            </Text>
            <Text style={[styles.value, { color: theme.primary }]}>
              {getString('common.clear')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.settingItem}
            onPress={async () => {
              try {
                await clearTranslationCache();
                getChapter();
                showToast(getString('translation.clearTranslationCache'));
              } catch {
                showToast(getString('translation.clearFailed'));
              }
            }}
          >
            <Text style={[styles.label, { color: theme.onSurface }]}>
              {getString('translation.clearTranslationCache')}
            </Text>
            <Text style={[styles.value, { color: theme.primary }]}>
              {getString('common.clear')}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.bottomSpacing} />
      </ScrollView>

      <LanguagePickerModal
        visible={languageModalVisible}
        onDismiss={() => setLanguageModalVisible(false)}
        currentLanguage={translateTargetLanguage}
        onSelect={code =>
          setTranslateSettings({ translateTargetLanguage: code })
        }
      />
    </>
  );
};

export default React.memo(TranslateTab);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: 24,
  },
  section: {
    marginVertical: 8,
  },
  settingItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  settingItemDisabled: {
    opacity: 0.4,
  },
  segmentedRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  segmentedRowNoPadding: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingRight: 0,
  },
  colorRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  modesContainer: {
    flexDirection: 'row',
  },
  scopeSection: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  scopeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modesContainerScrollable: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 8,
    paddingRight: 16,
  },
  modeButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    marginLeft: 8,
  },
  modeButtonText: {
    fontSize: 13,
    fontWeight: '500',
  },
  colorList: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  colorButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    marginHorizontal: 4,
  },
  colorButtonInherit: {
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  colorButtonLabel: {
    fontSize: 10,
    fontWeight: 'bold' as const,
  },
  colorButtonActive: {
    borderWidth: 2,
  },
  label: {
    fontSize: 16,
  },
  colorLabel: {
    fontSize: 16,
    marginRight: 16,
  },
  value: {
    fontSize: 14,
  },
  bottomSpacing: {
    height: 24,
  },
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
