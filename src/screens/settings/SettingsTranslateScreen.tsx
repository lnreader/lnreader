import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View, TouchableOpacity } from 'react-native';
import { Portal, Text, TextInput, Modal } from 'react-native-paper';
import { Appbar, Button, List, SafeAreaView } from '@components';
import { useTheme, useTranslateSettings } from '@hooks/persisted';
import { ToggleButton } from '@components/Common/ToggleButton';
import {
  getProviderApiKey,
  setProviderApiKey,
} from '@services/translate/providerKeys';
import {
  LanguagePickerModal,
  LANGUAGES,
  COLOR_PRESETS,
} from '@components/translation/TranslationOptions';
import SettingSwitch from './components/SettingSwitch';
import { getString } from '@i18n/translations';
import {
  TranslationLayout,
  MatchReaderStyle,
  DownloadNextTranslation,
} from '@components/translation/TranslationLayout';
import { PROVIDER_LIST, ProviderId } from '@services/translate/types';
import { showToast } from '@utils/showToast';

const AZURE_REGIONS = [
  { code: 'global', label: 'Global' },
  { code: 'australiaeast', label: 'Australia East' },
  { code: 'brazilsouth', label: 'Brazil South' },
  { code: 'canadacentral', label: 'Canada Central' },
  { code: 'centralindia', label: 'Central India' },
  { code: 'eastus', label: 'East US' },
  { code: 'eastus2', label: 'East US 2' },
  { code: 'francecentral', label: 'France Central' },
  { code: 'germanywestcentral', label: 'Germany West Central' },
  { code: 'japaneast', label: 'Japan East' },
  { code: 'koreacentral', label: 'Korea Central' },
  { code: 'northcentralus', label: 'North Central US' },
  { code: 'northeurope', label: 'North Europe' },
  { code: 'southcentralus', label: 'South Central US' },
  { code: 'southeastasia', label: 'Southeast Asia' },
  { code: 'switzerlandnorth', label: 'Switzerland North' },
  { code: 'uksouth', label: 'UK South' },
  { code: 'westeurope', label: 'West Europe' },
  { code: 'westus2', label: 'West US 2' },
];

const SettingsTranslateScreen = ({ navigation }: any) => {
  const theme = useTheme();
  const {
    translateEnabled,
    translateTargetLanguage,
    translateProvider,
    translateColor,
    translateItalic,
    translateUnderline,
    translateTextAlign,
    deeplPlan,
    microsoftRegion,
    setTranslateSettings,
  } = useTranslateSettings();

  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const [providerModalVisible, setProviderModalVisible] = useState(false);
  const [regionModalVisible, setRegionModalVisible] = useState(false);
  const [customRegionModalVisible, setCustomRegionModalVisible] =
    useState(false);
  const [customRegionInput, setCustomRegionInput] = useState('');

  const currentProvider = PROVIDER_LIST.find(
    p => p.id === (translateProvider ?? 'gtx'),
  )!;

  const getLanguageLabel = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    return lang ? lang.label : code.toUpperCase();
  };

  const getProviderDescription = (id: ProviderId): string => {
    switch (id) {
      case 'gtx':
        return getString('translation.providerGtxDesc');
      case 'google':
        return getString('translation.providerGoogleDesc');
      case 'deepl':
        return getString('translation.providerDeepLDesc');
      case 'microsoft':
        return getString('translation.providerMicrosoftDesc');
      default:
        return '';
    }
  };

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={getString('translation.settings')}
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      <ScrollView
        contentContainerStyle={styles.paddingBottom}
        style={{ backgroundColor: theme.background }}
      >
        <List.Section>
          <List.SubHeader theme={theme}>
            {getString('translation.generalOptions')}
          </List.SubHeader>

          <SettingSwitch
            label={getString('translation.enableTranslation')}
            description={getString('translation.enableTranslationDesc')}
            value={translateEnabled}
            onPress={() =>
              setTranslateSettings({ translateEnabled: !translateEnabled })
            }
            theme={theme}
          />

          {translateEnabled && (
            <>
              <List.Item
                title={getString('translation.defaultTargetLanguage')}
                description={getLanguageLabel(translateTargetLanguage)}
                onPress={() => setLanguageModalVisible(true)}
                theme={theme}
              />

              <DownloadNextTranslation />

              <List.SubHeader theme={theme}>
                {getString('translation.defaultTranslationLayout')}
              </List.SubHeader>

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

              <List.Divider theme={theme} />
              <List.SubHeader theme={theme}>
                {getString('translation.translationTypography')}
              </List.SubHeader>
              <MatchReaderStyle />

              <SettingSwitch
                label={getString('translation.italicText')}
                value={translateItalic}
                onPress={() =>
                  setTranslateSettings({ translateItalic: !translateItalic })
                }
                theme={theme}
              />

              <SettingSwitch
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
                <Text style={[styles.colorLabel, { color: theme.onSurface }]}>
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
                        translateColor === color && styles.colorButtonActive,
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

              <List.Divider theme={theme} />
              <List.SubHeader theme={theme}>
                {getString('translation.translationProvider')}
              </List.SubHeader>

              <List.Item
                title={getString('translation.provider')}
                description={`${
                  currentProvider.label
                }\n${getProviderDescription(currentProvider.id)}`}
                onPress={() => setProviderModalVisible(true)}
                theme={theme}
              />

              {/* API Key — only shown for providers that need one */}
              {currentProvider.requiresKey && (
                <ProviderKeySetting
                  key={currentProvider.id}
                  provider={currentProvider}
                />
              )}

              {/* DeepL Plan toggle */}
              {translateProvider === 'deepl' && (
                <List.Item
                  title={getString('translation.deeplPlan')}
                  description={
                    deeplPlan === 'pro'
                      ? getString('translation.deeplPlanPro')
                      : getString('translation.deeplPlanFree')
                  }
                  onPress={() =>
                    setTranslateSettings({
                      deeplPlan: deeplPlan === 'pro' ? 'free' : 'pro',
                    })
                  }
                  theme={theme}
                />
              )}

              {/* Microsoft Region input */}
              {translateProvider === 'microsoft' && (
                <List.Item
                  title={getString('translation.microsoftRegion')}
                  description={
                    AZURE_REGIONS.find(r => r.code === microsoftRegion)
                      ?.label ||
                    microsoftRegion ||
                    getString('translation.microsoftRegionDesc')
                  }
                  onPress={() => setRegionModalVisible(true)}
                  theme={theme}
                />
              )}
            </>
          )}
        </List.Section>
      </ScrollView>

      <LanguagePickerModal
        visible={languageModalVisible}
        onDismiss={() => setLanguageModalVisible(false)}
        currentLanguage={translateTargetLanguage}
        onSelect={code =>
          setTranslateSettings({ translateTargetLanguage: code })
        }
      />

      {/* Provider Picker Modal */}
      <Portal>
        <Modal
          visible={providerModalVisible}
          onDismiss={() => setProviderModalVisible(false)}
          contentContainerStyle={[
            styles.modalContent,
            { backgroundColor: theme.surface },
          ]}
        >
          <Text style={[styles.modalTitle, { color: theme.onSurface }]}>
            {getString('translation.selectProvider')}
          </Text>
          {PROVIDER_LIST.map(provider => (
            <List.Item
              key={provider.id}
              title={provider.label}
              description={getProviderDescription(provider.id)}
              onPress={() => {
                setTranslateSettings({ translateProvider: provider.id });
                setProviderModalVisible(false);
              }}
              right={
                (translateProvider ?? 'gtx') === provider.id
                  ? 'check'
                  : undefined
              }
              theme={theme}
            />
          ))}
        </Modal>
      </Portal>

      {/* Microsoft Region Picker Modal */}
      <Portal>
        <Modal
          visible={regionModalVisible}
          onDismiss={() => setRegionModalVisible(false)}
          contentContainerStyle={[
            styles.modalContent,
            styles.scrollModal,
            { backgroundColor: theme.surface },
          ]}
        >
          <Text style={[styles.modalTitle, { color: theme.onSurface }]}>
            {getString('translation.microsoftRegion')}
          </Text>
          <ScrollView style={styles.regionScrollList}>
            {AZURE_REGIONS.map(r => (
              <List.Item
                key={r.code}
                title={r.label}
                description={r.code}
                onPress={() => {
                  setTranslateSettings({ microsoftRegion: r.code });
                  setRegionModalVisible(false);
                }}
                right={microsoftRegion === r.code ? 'check' : undefined}
                theme={theme}
              />
            ))}
            <List.Item
              title="Custom..."
              description="Enter a custom Azure region identifier"
              onPress={() => {
                setCustomRegionInput(microsoftRegion || '');
                setRegionModalVisible(false);
                setCustomRegionModalVisible(true);
              }}
              right={
                AZURE_REGIONS.every(r => r.code !== microsoftRegion) &&
                microsoftRegion
                  ? 'check'
                  : undefined
              }
              theme={theme}
            />
          </ScrollView>
        </Modal>
      </Portal>

      {/* Custom Region Modal */}
      <Portal>
        <Modal
          visible={customRegionModalVisible}
          onDismiss={() => setCustomRegionModalVisible(false)}
          contentContainerStyle={[
            styles.modalContent,
            { backgroundColor: theme.surface },
          ]}
        >
          <Text style={[styles.modalTitle, { color: theme.onSurface }]}>
            Custom Azure Region
          </Text>
          <TextInput
            mode="outlined"
            value={customRegionInput}
            onChangeText={setCustomRegionInput}
            placeholder="e.g. francecentral"
            placeholderTextColor={theme.onSurfaceDisabled}
            underlineColor={theme.outline}
            style={[{ color: theme.onSurface }, styles.textInput]}
            theme={{ colors: { ...theme } }}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.buttonGroup}>
            <Button
              onPress={() => {
                setTranslateSettings({
                  microsoftRegion: customRegionInput.trim().toLowerCase(),
                });
                setCustomRegionModalVisible(false);
              }}
              style={styles.button}
              title={getString('common.save')}
              mode="contained"
            />
            <Button
              style={styles.button}
              onPress={() => setCustomRegionModalVisible(false)}
              title={getString('common.cancel')}
            />
          </View>
        </Modal>
      </Portal>
    </SafeAreaView>
  );
};

function ProviderKeySetting({
  provider,
}: {
  provider: (typeof PROVIDER_LIST)[number];
}) {
  const theme = useTheme();
  const [suffix, setSuffix] = useState('');
  const [input, setInput] = useState<string>();
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let active = true;
    getProviderApiKey(provider.id)
      .then(value => {
        if (active) setSuffix(value.slice(-4));
      })
      .catch(() => {
        if (active) showToast(getString('translation.apiKeyError'));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [provider.id]);

  async function open() {
    if (busy) return;
    setBusy(true);
    try {
      setInput(await getProviderApiKey(provider.id));
    } catch {
      showToast(getString('translation.apiKeyError'));
    } finally {
      setBusy(false);
    }
  }

  async function save(value: string) {
    if (busy) return;
    setBusy(true);
    try {
      await setProviderApiKey(provider.id, value);
      setSuffix(value.trim().slice(-4));
      setInput(undefined);
      showToast(
        getString(
          value.trim()
            ? 'translation.apiKeySaved'
            : 'translation.apiKeyCleared',
        ),
      );
    } catch {
      showToast(getString('translation.apiKeyError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <List.Item
        title={getString('translation.apiKey')}
        description={
          suffix ? '••••••••' + suffix : getString('translation.apiKeyDesc')
        }
        onPress={open}
        theme={theme}
      />
      <Portal>
        <Modal
          visible={input !== undefined}
          onDismiss={() => {
            if (!busy) setInput(undefined);
          }}
          contentContainerStyle={[
            styles.modalContent,
            { backgroundColor: theme.surface },
          ]}
        >
          <Text style={[styles.modalTitle, { color: theme.onSurface }]}>
            {getString('translation.apiKey')} — {provider.label}
          </Text>
          <TextInput
            mode="outlined"
            value={input ?? ''}
            editable={!busy}
            onChangeText={setInput}
            placeholder={getString('translation.apiKeyDesc')}
            placeholderTextColor={theme.onSurfaceDisabled}
            underlineColor={theme.outline}
            style={[{ color: theme.onSurface }, styles.textInput]}
            theme={{ colors: { ...theme } }}
            secureTextEntry
          />
          <View style={styles.buttonGroup}>
            <Button
              disabled={busy}
              onPress={() => save(input ?? '')}
              style={styles.button}
              title={getString('common.save')}
              mode="contained"
            />
            <Button
              style={styles.button}
              disabled={busy}
              onPress={() => save('')}
              title={getString('common.reset')}
            />
          </View>
        </Modal>
      </Portal>
    </>
  );
}

export default SettingsTranslateScreen;

const styles = StyleSheet.create({
  paddingBottom: { paddingBottom: 32 },
  modalContent: {
    margin: 20,
    borderRadius: 8,
    padding: 20,
    maxHeight: '80%',
  },
  modalTitle: {
    fontSize: 24,
    marginBottom: 16,
  },
  textInput: {
    borderRadius: 14,
    fontSize: 14,
    marginBottom: 8,
    marginTop: 8,
  },
  regionLabel: {
    fontSize: 16,
    marginTop: 12,
    marginBottom: 4,
  },
  button: {
    flex: 1,
    marginHorizontal: 8,
    marginTop: 16,
  },
  buttonGroup: {
    flexDirection: 'row-reverse',
  },
  scrollModal: {
    maxHeight: '85%',
  },
  regionScrollList: {
    marginTop: 8,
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
  modesContainerScrollable: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 8,
    paddingRight: 16,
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
    justifyContent: 'center',
    alignItems: 'center',
  },
  colorButtonLabel: {
    fontSize: 10,
    fontWeight: 'bold',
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
});
