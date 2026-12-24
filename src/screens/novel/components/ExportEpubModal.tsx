import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { HelperText, TextInput } from 'react-native-paper';

import { Dialog, RadioButton, SwitchItem } from '@components';
import NativeFile from '@modules/native-file';

import { useBoolean } from '@hooks';
import { getString } from '@i18n/translations';
import { useChapterReaderSettings, useTheme } from '@hooks/persisted';
import { useNovelTranslationSettings } from '@hooks/persisted/useNovelTranslationSettings';
import { useTranslationSettings } from '@hooks/persisted/useTranslationSettings';
import type { NovelInfo } from '@database/types';
import {
  loadTranslatedExport,
  type TranslatedExportSource,
} from '@services/epub/loadTranslatedExport';
import {
  selectExportChapters,
  type ExportRange,
  type ExportSelection,
  type MissingTranslationRule,
} from '@services/epub/selectExportChapters';
import {
  languageLabel,
  providerOrigin,
  type TranslationOrigin,
} from '@services/translation';
import { showToast } from '@utils/showToast';

interface ExportEpubModalProps {
  isVisible: boolean;
  novel?: Pick<NovelInfo, 'id' | 'pluginId'>;
  defaultFileName: string;
  onSubmit: (
    uri: string,
    fileName: string,
    options: EpubExportOptions,
    startChapter?: number,
    endChapter?: number,
  ) => Promise<void>;
  hideModal: () => void;
}

export interface EpubExportOptions {
  useAppTheme: boolean;
  useCustomCSS: boolean;
  useCustomJS: boolean;
  includeChapterNumber: boolean;
  /** Present only when the reader chose the translation. */
  translation?: {
    targetLang: string;
    selection: ExportSelection;
  };
}

/** The outcome of looking for saved translations, for one language. */
type TranslationScan = {
  targetLang: string;
  source?: TranslatedExportSource;
};

const parseRange = (start: string, end: string): ExportRange | undefined => {
  const range = { start: Number(start), end: Number(end) };
  return Number.isInteger(range.start) &&
    Number.isInteger(range.end) &&
    range.start >= 1 &&
    range.end >= 1
    ? range
    : undefined;
};

const ExportEpubModal: React.FC<ExportEpubModalProps> = ({
  isVisible,
  novel,
  defaultFileName,
  onSubmit: onSubmitProp,
  hideModal,
}) => {
  const theme = useTheme();
  const {
    epubLocation = '',
    epubUseAppTheme = false,
    epubUseCustomCSS = false,
    epubUseCustomJS = false,
    epubIncludeChapterNumber = false,
    setChapterReaderSettings,
  } = useChapterReaderSettings();

  const [uri, setUri] = useState(epubLocation);
  const [editedFileName, setEditedFileName] = useState<string>();
  const useAppTheme = useBoolean(epubUseAppTheme);
  const useCustomCSS = useBoolean(epubUseCustomCSS);
  const useCustomJS = useBoolean(epubUseCustomJS);
  const includeChapterNumber = useBoolean(epubIncludeChapterNumber);
  const exportAll = useBoolean(true);
  const [startChapter, setStartChapter] = useState('');
  const [endChapter, setEndChapter] = useState('');
  const [fileNameError, setFileNameError] = useState(false);
  const [rangeError, setRangeError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const {
    enabled: translationEnabled,
    targetLang: globalTargetLang,
    config: translationConfig,
  } = useTranslationSettings();
  const novelId = novel?.id;
  const pluginId = novel?.pluginId;
  const { targetLang: novelTargetLang } = useNovelTranslationSettings(
    novelId ?? 0,
  );
  const targetLang = novelTargetLang ?? globalTargetLang;
  const [scan, setScan] = useState<TranslationScan>();
  const [wantsTranslation, setWantsTranslation] = useState(false);
  // Same order of preference as the reader screen, so the book matches it.
  const [preferred, setPreferred] = useState<TranslationOrigin>(() =>
    providerOrigin(translationConfig.provider),
  );
  const [missingRule, setMissingRule] =
    useState<MissingTranslationRule>('keepOriginal');

  useEffect(() => {
    if (!translationEnabled || novelId === undefined || !pluginId) {
      return;
    }
    let active = true;
    loadTranslatedExport({ id: novelId, pluginId }, targetLang)
      .then(source => active && setScan({ targetLang, source }))
      .catch(() => active && setScan({ targetLang }));
    return () => {
      active = false;
    };
  }, [novelId, pluginId, targetLang, translationEnabled]);

  const scanned = scan?.targetLang === targetLang ? scan : undefined;
  const source =
    translationEnabled && scanned?.source?.hasTranslations
      ? scanned.source
      : undefined;
  const translatedSource = wantsTranslation ? source : undefined;

  const selection = useMemo(() => {
    const range = exportAll.value
      ? undefined
      : parseRange(startChapter, endChapter);
    if (
      !translatedSource ||
      (!exportAll.value && (!range || range.start > range.end))
    ) {
      return undefined;
    }
    return selectExportChapters({
      chapters: translatedSource.chapters,
      translations: translatedSource.translations,
      preferred,
      missingRule,
      range,
    });
  }, [
    endChapter,
    exportAll.value,
    missingRule,
    preferred,
    startChapter,
    translatedSource,
  ]);

  // Named apart from the original, because an export replaces a file of the
  // same name without asking.
  const fileName =
    editedFileName ??
    (translatedSource ? `${defaultFileName} (${targetLang})` : defaultFileName);

  const language = languageLabel(targetLang);
  let translationLabel = getString(
    'novelScreen.exportEpubModal.sourceTranslation',
    { language },
  );
  if (!scanned) {
    translationLabel = getString(
      'novelScreen.exportEpubModal.sourceTranslationChecking',
      { language },
    );
  } else if (!scanned.source) {
    translationLabel = getString(
      'novelScreen.exportEpubModal.sourceTranslationFailed',
      { language },
    );
  } else if (!source) {
    translationLabel = getString(
      'novelScreen.exportEpubModal.sourceTranslationNone',
      { language },
    );
  }

  const onDismiss = () => {
    if (submitting) {
      return;
    }

    hideModal();
    setUri(epubLocation);
    setEditedFileName(undefined);
    setWantsTranslation(false);
    setFileNameError(false);
    setRangeError('');
    exportAll.setTrue();
    setStartChapter('');
    setEndChapter('');
  };

  const onSubmit = async () => {
    const trimmedFileName = fileName.trim();
    if (!trimmedFileName) {
      setFileNameError(true);
      return;
    }

    let start: number | undefined;
    let end: number | undefined;

    if (!exportAll.value) {
      const range = parseRange(startChapter, endChapter);
      if (!range) {
        setRangeError(getString('novelScreen.exportEpubModal.invalidRange'));
        return;
      }

      ({ start, end } = range);
      if (start > end) {
        setRangeError(
          getString('novelScreen.exportEpubModal.startGreaterThanEnd'),
        );
        return;
      }
    }

    if (selection && !selection.counts.translated) {
      return;
    }

    setFileNameError(false);
    setRangeError('');
    setChapterReaderSettings({
      epubLocation: uri,
      epubUseAppTheme: useAppTheme.value,
      epubUseCustomCSS: useCustomCSS.value,
      epubUseCustomJS: useCustomJS.value,
      epubIncludeChapterNumber: includeChapterNumber.value,
    });

    setSubmitting(true);
    try {
      await onSubmitProp(
        uri,
        trimmedFileName,
        {
          useAppTheme: useAppTheme.value,
          useCustomCSS: useCustomCSS.value,
          useCustomJS: useCustomJS.value,
          includeChapterNumber: includeChapterNumber.value,
          ...(selection ? { translation: { targetLang, selection } } : {}),
        },
        start,
        end,
      );
      hideModal();
    } finally {
      setSubmitting(false);
    }
  };

  const openFolderPicker = async () => {
    try {
      const result = await NativeFile.pickDirectory();
      setUri(result.uri);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <Dialog.Root visible={isVisible} onDismiss={onDismiss}>
      <Dialog.Header>
        <Dialog.Title>
          {getString('novelScreen.exportEpubModal.title')}
        </Dialog.Title>
        <Dialog.Description>
          {getString('novelScreen.exportEpubModal.description')}
        </Dialog.Description>
      </Dialog.Header>
      <Dialog.ScrollArea>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.form}>
            <Pressable
              accessibilityHint={uri || undefined}
              accessibilityLabel={getString(
                'novelScreen.exportEpubModal.selectFolder',
              )}
              accessibilityRole="button"
              onPress={() => void openFolderPicker()}
            >
              <TextInput
                editable={false}
                label={getString('novelScreen.exportEpubModal.directory')}
                mode="outlined"
                pointerEvents="none"
                placeholder={getString(
                  'novelScreen.exportEpubModal.selectFolder',
                )}
                right={
                  <TextInput.Icon
                    accessibilityLabel={getString(
                      'novelScreen.exportEpubModal.selectFolder',
                    )}
                    forceTextInputFocus={false}
                    icon="folder-outline"
                    onPress={() => void openFolderPicker()}
                  />
                }
                theme={{ colors: { ...theme } }}
                value={uri}
              />
            </Pressable>
            <View>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                error={fileNameError}
                label={getString('novelScreen.exportEpubModal.fileName')}
                mode="outlined"
                onChangeText={value => {
                  setEditedFileName(value);
                  if (value.trim()) {
                    setFileNameError(false);
                  }
                }}
                onSubmitEditing={() => void onSubmit()}
                returnKeyType="done"
                right={<TextInput.Affix text=".epub" />}
                theme={{ colors: { ...theme } }}
                value={fileName}
              />
              {fileNameError ? (
                <HelperText type="error">
                  {getString('novelScreen.exportEpubModal.fileNameRequired')}
                </HelperText>
              ) : null}
            </View>
          </View>
          {translationEnabled && novel ? (
            <View accessibilityRole="radiogroup">
              <Text style={[styles.sectionTitle, { color: theme.onSurface }]}>
                {getString('novelScreen.exportEpubModal.source')}
              </Text>
              <RadioButton
                label={getString('novelScreen.exportEpubModal.sourceOriginal')}
                status={!translatedSource}
                onPress={() => setWantsTranslation(false)}
                theme={theme}
              />
              <View
                pointerEvents={source ? 'auto' : 'none'}
                style={source ? undefined : styles.unavailable}
              >
                <RadioButton
                  label={translationLabel}
                  status={Boolean(translatedSource)}
                  onPress={source ? () => setWantsTranslation(true) : undefined}
                  theme={theme}
                />
              </View>
            </View>
          ) : null}
          {translatedSource?.hasBothOrigins ? (
            <View accessibilityRole="radiogroup">
              <Text style={[styles.sectionTitle, { color: theme.onSurface }]}>
                {getString('novelScreen.exportEpubModal.preferred')}
              </Text>
              <RadioButton
                label={getString('novelScreen.exportEpubModal.preferOffline')}
                status={preferred === 'offline'}
                onPress={() => setPreferred('offline')}
                theme={theme}
              />
              <RadioButton
                label={getString('novelScreen.exportEpubModal.preferOnline')}
                status={preferred === 'online'}
                onPress={() => setPreferred('online')}
                theme={theme}
              />
            </View>
          ) : null}
          <SwitchItem
            label={getString('novelScreen.exportEpubModal.exportAll')}
            value={exportAll.value}
            onPress={() => {
              exportAll.toggle();
              setRangeError('');
            }}
            theme={theme}
          />
          <SwitchItem
            label={getString(
              'novelScreen.exportEpubModal.includeChapterNumber',
            )}
            value={includeChapterNumber.value}
            onPress={includeChapterNumber.toggle}
            theme={theme}
          />
          {!exportAll.value ? (
            <>
              <View style={styles.rangeInputs}>
                <TextInput
                  error={Boolean(rangeError)}
                  label={getString('novelScreen.exportEpubModal.startChapter')}
                  value={startChapter}
                  onChangeText={value => {
                    setStartChapter(value);
                    setRangeError('');
                  }}
                  keyboardType="number-pad"
                  mode="outlined"
                  returnKeyType="next"
                  theme={{ colors: { ...theme } }}
                  style={styles.rangeInput}
                />
                <TextInput
                  error={Boolean(rangeError)}
                  label={getString('novelScreen.exportEpubModal.endChapter')}
                  value={endChapter}
                  onChangeText={value => {
                    setEndChapter(value);
                    setRangeError('');
                  }}
                  keyboardType="number-pad"
                  mode="outlined"
                  onSubmitEditing={() => void onSubmit()}
                  returnKeyType="done"
                  theme={{ colors: { ...theme } }}
                  style={styles.rangeInput}
                />
              </View>
              <HelperText
                style={styles.rangeError}
                type="error"
                visible={Boolean(rangeError)}
              >
                {rangeError}
              </HelperText>
              {translatedSource ? (
                <Text style={[styles.note, { color: theme.onSurfaceVariant }]}>
                  {getString(
                    'novelScreen.exportEpubModal.rangeCountsTranslated',
                    { total: translatedSource.chapters.length },
                  )}
                </Text>
              ) : null}
            </>
          ) : null}
          {selection ? (
            <>
              <Text style={[styles.note, { color: theme.onSurface }]}>
                {getString('novelScreen.exportEpubModal.translatedCount', {
                  translated: selection.counts.translated,
                  total: selection.counts.total,
                })}
              </Text>
              {selection.counts.translationOnly ? (
                <Text style={[styles.note, { color: theme.onSurfaceVariant }]}>
                  {getString(
                    'novelScreen.exportEpubModal.translationOnlyCount',
                    { count: selection.counts.translationOnly },
                  )}
                </Text>
              ) : null}
              {!selection.counts.translated ? (
                <HelperText style={styles.rangeError} type="error">
                  {getString('novelScreen.exportEpubModal.noneTranslated')}
                </HelperText>
              ) : selection.counts.missing ? (
                <View accessibilityRole="radiogroup">
                  <Text
                    style={[styles.sectionTitle, { color: theme.onSurface }]}
                  >
                    {getString('novelScreen.exportEpubModal.missing', {
                      count: selection.counts.missing,
                    })}
                  </Text>
                  <RadioButton
                    label={getString('novelScreen.exportEpubModal.missingKeep')}
                    status={missingRule === 'keepOriginal'}
                    onPress={() => setMissingRule('keepOriginal')}
                    theme={theme}
                  />
                  <RadioButton
                    label={getString(
                      'novelScreen.exportEpubModal.missingLeaveOut',
                    )}
                    status={missingRule === 'leaveOut'}
                    onPress={() => setMissingRule('leaveOut')}
                    theme={theme}
                  />
                </View>
              ) : null}
            </>
          ) : null}
          <SwitchItem
            label={getString('novelScreen.exportEpubModal.applyReaderTheme')}
            value={useAppTheme.value}
            onPress={useAppTheme.toggle}
            theme={theme}
          />
          <SwitchItem
            label={getString('novelScreen.exportEpubModal.includeCustomCSS')}
            value={useCustomCSS.value}
            onPress={useCustomCSS.toggle}
            theme={theme}
          />
          <SwitchItem
            label={getString('novelScreen.exportEpubModal.includeCustomJS')}
            description={getString(
              'novelScreen.exportEpubModal.customJSWarning',
            )}
            value={useCustomJS.value}
            onPress={useCustomJS.toggle}
            theme={theme}
          />
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action
          disabled={submitting}
          onPress={onDismiss}
          title={getString('common.cancel')}
        />
        <Dialog.Action
          disabled={submitting}
          loading={submitting}
          onPress={() => void onSubmit()}
          title={getString('novelScreen.exportEpubModal.export')}
        />
      </Dialog.Actions>
    </Dialog.Root>
  );
};

export default ExportEpubModal;

const styles = StyleSheet.create({
  form: {
    gap: 12,
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  note: {
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  rangeInputs: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
  },
  rangeError: {
    paddingHorizontal: 16,
  },
  rangeInput: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 8,
  },
  sectionTitle: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  unavailable: {
    opacity: 0.5,
  },
});
