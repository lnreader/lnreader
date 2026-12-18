import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  Button,
  RadioButton,
  Switch,
  Text,
  TextInput,
} from 'react-native-paper';

import { Appbar, SafeAreaView } from '@components';
import { useTheme } from '@hooks/persisted';
import { TranslationSettingsScreenProps } from '@navigators/types';
import { clearAllTranslations } from '@services/translation/cache';
import { translateTexts } from '@services/translation/engine';
import { createProviders } from '@services/translation/providers';
import { useTranslationSettings } from '@services/translation/settings';
import type { TranslationProviderId } from '@services/translation/types';
import { showToast } from '@utils/showToast';

const PROVIDERS: { id: TranslationProviderId; label: string }[] = [
  { id: 'googleEnhanced', label: 'Google Translate Enhanced (free)' },
  { id: 'googleSimple', label: 'Google Translate Simple (free)' },
  { id: 'libreTranslate', label: 'LibreTranslate' },
  {
    id: 'openAiCompatible',
    label: 'OpenAI-compatible (OpenAI, DeepSeek, Ollama)',
  },
];

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}

const NumberField = ({
  label,
  value,
  min,
  max,
  onCommit,
}: NumberFieldProps) => {
  const [text, setText] = useState(String(value));

  const commit = () => {
    const parsed = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setText(String(clamped));
    onCommit(clamped);
  };

  return (
    <TextInput
      mode="outlined"
      dense
      label={label}
      value={text}
      keyboardType="number-pad"
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      style={styles.field}
    />
  );
};

interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secure?: boolean;
}

const TextField = ({
  label,
  value,
  onChangeText,
  placeholder,
  secure,
}: TextFieldProps) => (
  <TextInput
    mode="outlined"
    dense
    label={label}
    value={value}
    placeholder={placeholder}
    secureTextEntry={secure}
    autoCapitalize="none"
    autoCorrect={false}
    onChangeText={onChangeText}
    style={styles.field}
  />
);

const SettingsTranslationScreen = ({
  navigation,
}: TranslationSettingsScreenProps) => {
  const theme = useTheme();
  const { settings, updateSettings } = useTranslationSettings();
  const [testing, setTesting] = useState(false);

  const testProvider = async () => {
    setTesting(true);
    try {
      const [result] = await translateTexts(['Hello, world.'], {
        providers: createProviders(settings),
        source: 'auto',
        target: settings.targetLanguage,
        batchSize: 1,
        requestDelayMs: 0,
        timeoutMs: settings.timeoutMs,
        retryCount: 0,
      });
      showToast(`Translation works: ${result}`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const clearCache = async () => {
    await clearAllTranslations();
    showToast('Translation cache cleared');
  };

  return (
    <SafeAreaView excludeTop>
      <Appbar
        mode="small"
        title="Translation"
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      <ScrollView
        style={[{ backgroundColor: theme.background }, styles.flex]}
        contentContainerStyle={styles.content}
      >
        <Text style={[styles.heading, { color: theme.primary }]}>Provider</Text>
        <RadioButton.Group
          onValueChange={value =>
            updateSettings({ provider: value as TranslationProviderId })
          }
          value={settings.provider}
        >
          {PROVIDERS.map(provider => (
            <RadioButton.Item
              key={provider.id}
              label={provider.label}
              value={provider.id}
              color={theme.primary}
              labelStyle={{ color: theme.onSurface }}
            />
          ))}
        </RadioButton.Group>
        <Text style={[styles.note, { color: theme.onSurfaceVariant }]}>
          The Google providers need no API key. They use an unofficial endpoint
          that Google can change or block at any time.
        </Text>

        <Text style={[styles.heading, { color: theme.primary }]}>Languages</Text>
        <TextField
          label="Source language (auto = detect)"
          value={settings.sourceLanguage}
          onChangeText={value => updateSettings({ sourceLanguage: value.trim() })}
        />
        <TextField
          label="Target language code (fa = Persian)"
          value={settings.targetLanguage}
          onChangeText={value => updateSettings({ targetLanguage: value.trim() })}
        />

        {settings.provider === 'libreTranslate' ? (
          <>
            <Text style={[styles.heading, { color: theme.primary }]}>
              LibreTranslate
            </Text>
            <TextField
              label="Server URL"
              placeholder="https://your-server.example"
              value={settings.libreTranslateUrl}
              onChangeText={value => updateSettings({ libreTranslateUrl: value })}
            />
            <TextField
              label="API key (only if the server needs one)"
              secure
              value={settings.libreTranslateApiKey}
              onChangeText={value =>
                updateSettings({ libreTranslateApiKey: value })
              }
            />
          </>
        ) : null}

        {settings.provider === 'openAiCompatible' ? (
          <>
            <Text style={[styles.heading, { color: theme.primary }]}>
              OpenAI-compatible server
            </Text>
            <TextField
              label="Base URL"
              value={settings.openAiBaseUrl}
              onChangeText={value => updateSettings({ openAiBaseUrl: value })}
            />
            <TextField
              label="Model"
              value={settings.openAiModel}
              onChangeText={value => updateSettings({ openAiModel: value })}
            />
            <TextField
              label="API key (not needed for local servers)"
              secure
              value={settings.openAiApiKey}
              onChangeText={value => updateSettings({ openAiApiKey: value })}
            />
          </>
        ) : null}

        <Text style={[styles.heading, { color: theme.primary }]}>Requests</Text>
        <NumberField
          label="Batch size (texts per request)"
          value={settings.batchSize}
          min={1}
          max={100}
          onCommit={value => updateSettings({ batchSize: value })}
        />
        <NumberField
          label="Delay between requests (ms)"
          value={settings.requestDelayMs}
          min={0}
          max={10000}
          onCommit={value => updateSettings({ requestDelayMs: value })}
        />
        <NumberField
          label="Request timeout (ms)"
          value={settings.timeoutMs}
          min={1000}
          max={120000}
          onCommit={value => updateSettings({ timeoutMs: value })}
        />
        <NumberField
          label="Retries"
          value={settings.retryCount}
          min={0}
          max={10}
          onCommit={value => updateSettings({ retryCount: value })}
        />

        <View style={styles.row}>
          <Text style={[styles.rowLabel, { color: theme.onSurface }]}>
            Translate chapters automatically when opened
          </Text>
          <Switch
            value={settings.autoTranslate}
            onValueChange={value => updateSettings({ autoTranslate: value })}
          />
        </View>

        <Button
          mode="contained"
          loading={testing}
          disabled={testing}
          onPress={testProvider}
          style={styles.button}
        >
          Test provider
        </Button>
        <Button mode="outlined" onPress={clearCache} style={styles.button}>
          Clear translation cache
        </Button>
      </ScrollView>
    </SafeAreaView>
  );
};

export default SettingsTranslationScreen;

const styles = StyleSheet.create({
  button: { marginTop: 12 },
  content: { padding: 16, paddingBottom: 32 },
  field: { marginTop: 8 },
  flex: { flex: 1 },
  heading: { fontSize: 14, fontWeight: '600', marginTop: 20 },
  note: { fontSize: 12, marginTop: 4 },
  row: { alignItems: 'center', flexDirection: 'row', marginTop: 16 },
  rowLabel: { flex: 1, paddingRight: 12 },
});
