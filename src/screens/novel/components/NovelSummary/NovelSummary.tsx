import { getString } from '@i18n/translations';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@react-native-vector-icons/material-design-icons';

import {
  LANGUAGES,
  LanguagePickerModal,
} from '@components/translation/TranslationOptions';
import {
  initialTranslateSettings,
  useTranslateSettings,
  type TranslateSettings,
} from '@hooks/persisted/useTranslateSettings';
import { getProviderConfig } from '@services/translate/providerConfig';
import { GtxCooldownError } from '@services/translate/providers/gtxQueue';
import { translationAttributes } from '@utils/chapterHtml';
import { translateSummary } from '@utils/translate';
import { ThemeColors } from '@theme/types';

interface NovelSummaryProps {
  summary: string;
  isExpanded: boolean;
  theme: ThemeColors;
}

const NovelSummary = (props: NovelSummaryProps) => {
  const settings = useTranslateSettings();
  if (!props.summary.trim()) {
    return <SummaryText {...props} summary="" />;
  }
  if (!settings.translateEnabled) return <SummaryText {...props} />;

  // A refresh or a change of provider must also discard in-flight results.
  const {
    translateProvider,
    translateTargetLanguage,
    deeplPlan,
    microsoftRegion,
  } = settings;
  return (
    <TranslatableSummary
      key={JSON.stringify([
        translateProvider,
        translateTargetLanguage,
        deeplPlan,
        microsoftRegion,
        props.summary,
      ])}
      {...props}
      settings={settings}
    />
  );
};

function TranslatableSummary({
  summary,
  theme,
  isExpanded,
  settings,
}: NovelSummaryProps & { settings: TranslateSettings }) {
  const [language, setLanguage] = useState(
    settings.translateTargetLanguage ||
      initialTranslateSettings.translateTargetLanguage,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [translated, setTranslated] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const results = useRef(new Map<string, string>());
  useEffect(() => () => request.current?.abort(), []);

  const showOriginal = () => {
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setTranslated('');
    setError('');
  };

  const translate = async () => {
    if (request.current) return;
    const cached = results.current.get(language);
    if (cached) {
      setTranslated(cached);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const provider = settings.translateProvider ?? 'gtx';
      const config = await getProviderConfig(provider, settings, signal);
      if (signal.aborted) return;
      if (provider !== 'gtx' && !config.apiKey) {
        setError(getString('novelScreen.summaryKeyRequired'));
        return;
      }
      const result = await translateSummary(summary, language, config);
      if (signal.aborted) return;
      results.current.set(language, result);
      setTranslated(result);
    } catch (failure) {
      if (signal.aborted) return;
      setError(
        failure instanceof GtxCooldownError
          ? getString('novelScreen.summaryPaused', {
              time: new Date(failure.retryAt).toLocaleString(),
            })
          : getString('translation.failed'),
      );
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  };

  const label =
    LANGUAGES.find(item => item.code === language)?.label ??
    language.toUpperCase();
  const action = loading
    ? getString('common.cancel')
    : translated
      ? getString('novelScreen.showOriginal')
      : error
        ? getString('common.retry')
        : getString('novelScreen.translateSummary');
  return (
    <>
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action}
          accessibilityState={{ busy: loading }}
          onPress={loading || translated ? showOriginal : translate}
          style={styles.action}
          android_ripple={{ color: theme.surfaceVariant }}
        >
          {loading ? (
            <ActivityIndicator size="small" color={theme.primary} />
          ) : (
            <MaterialCommunityIcons
              name={translated ? 'undo' : 'translate'}
              size={19}
              color={theme.primary}
            />
          )}
          <Text style={[styles.actionLabel, { color: theme.primary }]}>
            {action}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={getString('translation.translateTo', {
            language: label,
          })}
          accessibilityHint={getString('translation.selectTargetLanguage')}
          onPress={() => setPickerOpen(true)}
          style={styles.language}
        >
          <View
            style={[styles.chip, { backgroundColor: theme.surfaceVariant }]}
          >
            <Text style={{ color: theme.onSurfaceVariant }}>{label}</Text>
            <MaterialCommunityIcons
              name="chevron-down"
              color={theme.onSurfaceVariant}
              size={18}
            />
          </View>
        </Pressable>
      </View>
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.error, { color: theme.error }]}
        >
          {error}
        </Text>
      ) : null}
      <SummaryText
        theme={theme}
        summary={translated || summary}
        isExpanded={isExpanded}
        language={translated ? language : undefined}
      />
      {pickerOpen && (
        <LanguagePickerModal
          visible
          currentLanguage={language}
          onDismiss={() => setPickerOpen(false)}
          onSelect={code => {
            if (language === code) return;
            showOriginal();
            setLanguage(code);
          }}
        />
      )}
    </>
  );
}

const SummaryText = ({
  summary,
  isExpanded,
  theme,
  language,
}: NovelSummaryProps & { language?: string }) => {
  const textColor = theme.onSurfaceVariant;
  const direction = language ? translationAttributes(language).dir : undefined;

  const [expanded, setExpanded] = useState(isExpanded);
  return (
    <Pressable
      style={styles.summaryContainer}
      onPress={() => setExpanded(value => !value)}
      disabled={!summary}
      accessibilityState={{ expanded }}
    >
      <Text
        style={[
          styles.summaryText,
          { color: textColor },
          direction && {
            writingDirection: direction === 'rtl' ? 'rtl' : 'ltr',
            textAlign: direction === 'rtl' ? 'right' : 'left',
          },
        ]}
        numberOfLines={expanded ? undefined : 3}
      >
        {summary || getString('novelScreen.noSummary')}
      </Text>
      {summary ? (
        <MaterialCommunityIcons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          color={theme.onBackground}
          size={24}
          style={styles.icon}
        />
      ) : null}
    </Pressable>
  );
};

export default NovelSummary;

const styles = StyleSheet.create({
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    columnGap: 8,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: 8,
    flexShrink: 1,
  },
  actionLabel: { fontWeight: '500', flexShrink: 1 },
  language: { minHeight: 48, justifyContent: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 6,
    gap: 4,
  },
  error: { paddingHorizontal: 16 },
  icon: { alignSelf: 'center' },
  summaryContainer: {
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  summaryText: {
    lineHeight: 20,
  },
});
