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
import { List, SwitchItem } from '@components/index';
import { ToggleButton } from '@components/Common/ToggleButton';
import { PROVIDER_LIST } from '@services/translate/types';
import { TranslationActions } from './TranslationActions';
import { getString } from '@i18n/translations';
import {
  TranslationLayout,
  MatchReaderStyle,
  DownloadNextTranslation,
} from '@components/translation/TranslationLayout';

import {
  COLOR_PRESETS,
  LANGUAGES,
  LanguagePickerModal,
} from '@components/translation/TranslationOptions';

interface TranslateTabProps {
  scrollRef: React.Ref<ScrollViewInstance>;
  novel: { id: number; pluginId: string };
  chapterId?: number;
  getChapter: () => Promise<unknown>;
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
    translateProvider = 'gtx',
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
  const provider = PROVIDER_LIST.find(item => item.id === translateProvider);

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
            {provider?.label ?? getString('translation.title')}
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

              <DownloadNextTranslation />
              <TranslationLayout />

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
                  <MatchReaderStyle />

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

          <TranslationActions
            key={`${novel.pluginId}:${novel.id}:${chapterId}`}
            novel={novel}
            chapterId={chapterId}
            enabled={translateEnabled}
            getChapter={getChapter}
          />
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
});
