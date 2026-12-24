import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMMKVBoolean } from 'react-native-mmkv';

import { Appbar, ConfirmationDialog, List, SafeAreaView } from '@components';
import { useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import NativeTranslator from '@modules/native-translator';
import { SettingsStackParamList } from '@navigators/types';
import { languageLabel } from '@services/translation';
import {
  GOOGLE_TRANSLATE_BADGE,
  GOOGLE_TRANSLATE_BADGE_LABEL,
  GOOGLE_TRANSLATE_BADGE_SIZE,
  GOOGLE_TRANSLATE_DISCLAIMER,
} from '@services/translation/attribution';
import { showToast } from '@utils/showToast';

import SettingSwitch from '../components/SettingSwitch';
import {
  BUILT_IN_LANGUAGE,
  deleteOfflineModel,
  downloadOfflineModel,
  refreshOfflineModels,
  useOfflineModels,
} from './offlineModels';

type TranslationModelsProps = NativeStackScreenProps<
  SettingsStackParamList,
  'TranslationModels'
>;

export const OFFLINE_MODELS_WIFI_ONLY = 'OFFLINE_MODELS_WIFI_ONLY';

const GOOGLE_TRANSLATE_URL = 'https://translate.google.com';
const CLOUD_TRANSLATION_URL = 'https://cloud.google.com/translate';
const GOOGLE_PRIVACY_URL = 'https://policies.google.com/privacy';

const toastError = (error: unknown) =>
  showToast(error instanceof Error ? error.message : String(error));

const SettingsTranslationModelsScreen = ({
  navigation,
}: TranslationModelsProps) => {
  const theme = useTheme();
  const [wifiOnly = true, setWifiOnly] = useMMKVBoolean(
    OFFLINE_MODELS_WIFI_ONLY,
  );
  const { downloaded, sizes, downloading, errors } = useOfflineModels();
  const [deleting, setDeleting] = useState<string>();

  useEffect(() => {
    refreshOfflineModels().catch(toastError);
  }, []);

  const sections = useMemo(() => {
    if (!downloaded) {
      return [];
    }
    const byLabel = (a: string, b: string) =>
      languageLabel(a).localeCompare(languageLabel(b));
    return [
      {
        title: getString('onDeviceTranslation.downloaded'),
        data: [BUILT_IN_LANGUAGE, ...downloaded.slice().sort(byLabel)],
      },
      {
        title: getString('onDeviceTranslation.available'),
        data: NativeTranslator.getSupportedLanguages()
          .filter(
            language =>
              language !== BUILT_IN_LANGUAGE && !downloaded.includes(language),
          )
          .sort(byLabel),
      },
    ];
  }, [downloaded]);

  const renderLanguage = ({ item: language }: { item: string }) => {
    const title = languageLabel(language);
    if (language === BUILT_IN_LANGUAGE) {
      return (
        <List.Item
          title={title}
          description={getString('onDeviceTranslation.builtIn')}
          theme={theme}
        />
      );
    }
    if (downloaded?.includes(language)) {
      const size = sizes[language];
      return (
        <List.Item
          title={title}
          description={
            size
              ? getString('onDeviceTranslation.sizeOnDevice', {
                  size: Math.max(1, Math.round(size / 1_000_000)),
                })
              : getString('onDeviceTranslation.downloaded')
          }
          right="delete-outline"
          onPress={() => setDeleting(language)}
          theme={theme}
        />
      );
    }
    if (downloading.includes(language)) {
      return (
        <List.Item
          title={title}
          description={getString('onDeviceTranslation.downloading')}
          right={<ActivityIndicator color={theme.primary} />}
          theme={theme}
        />
      );
    }
    return (
      <List.Item
        title={title}
        description={
          errors[language] ?? getString('onDeviceTranslation.download')
        }
        right={errors[language] ? 'alert-circle-outline' : 'download-outline'}
        onPress={() => void downloadOfflineModel(language, wifiOnly)}
        theme={theme}
      />
    );
  };

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={getString('onDeviceTranslation.title')}
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      <SectionList
        sections={sections}
        keyExtractor={language => language}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        renderItem={renderLanguage}
        renderSectionHeader={({ section }) => (
          <List.SubHeader theme={theme}>{section.title}</List.SubHeader>
        )}
        ListHeaderComponent={
          <>
            <Pressable
              accessibilityLabel={GOOGLE_TRANSLATE_BADGE_LABEL}
              accessibilityRole="link"
              onPress={() => void Linking.openURL(GOOGLE_TRANSLATE_URL)}
              style={styles.badge}
            >
              <Image
                source={{ uri: GOOGLE_TRANSLATE_BADGE }}
                style={GOOGLE_TRANSLATE_BADGE_SIZE}
              />
            </Pressable>
            <List.InfoItem
              title={getString('onDeviceTranslation.privacy')}
              theme={theme}
            />
            <SettingSwitch
              label={getString('onDeviceTranslation.wifiOnly')}
              description={getString('onDeviceTranslation.wifiOnlyDesc')}
              value={wifiOnly}
              onPress={() => setWifiOnly(!wifiOnly)}
              theme={theme}
            />
          </>
        }
        ListFooterComponent={
          <View>
            <List.Divider theme={theme} />
            <List.Item
              title={getString('onDeviceTranslation.aboutTranslation')}
              description={getString(
                'onDeviceTranslation.aboutTranslationDesc',
              )}
              onPress={() => void Linking.openURL(CLOUD_TRANSLATION_URL)}
              theme={theme}
            />
            <List.Item
              title={getString('onDeviceTranslation.googlePrivacyPolicy')}
              onPress={() => void Linking.openURL(GOOGLE_PRIVACY_URL)}
              theme={theme}
            />
            <Text
              style={[styles.disclaimer, { color: theme.onSurfaceVariant }]}
            >
              {GOOGLE_TRANSLATE_DISCLAIMER}
            </Text>
          </View>
        }
      />
      <ConfirmationDialog
        title={getString('onDeviceTranslation.deleteTitle', {
          language: deleting ? languageLabel(deleting) : '',
        })}
        message={getString('onDeviceTranslation.deleteMessage', {
          language: deleting ? languageLabel(deleting) : '',
        })}
        confirmLabel={getString('common.delete')}
        visible={deleting !== undefined}
        onConfirm={async () => {
          if (deleting) {
            await deleteOfflineModel(deleting).catch(toastError);
          }
        }}
        onDismiss={() => setDeleting(undefined)}
      />
    </SafeAreaView>
  );
};

export default SettingsTranslationModelsScreen;

const styles = StyleSheet.create({
  // Google's badge is dark grey and may not be recoloured, so it needs a
  // light background in every theme.
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#ffffff',
    margin: 16,
    padding: 8,
  },
  content: {
    paddingBottom: 40,
  },
  disclaimer: {
    fontSize: 12,
    padding: 16,
  },
});
