import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import DeviceInfo from 'react-native-device-info';

import * as Linking from 'expo-linking';
import { version } from '../../../package.json';

import { getString } from '@i18n/translations';
import { setStringAsync } from 'expo-clipboard';
import { useTheme } from '@hooks/persisted';
import { List, SafeAreaView } from '@components';
import {
  checkForForkUpdate,
  openApk,
  FORK_REPOSITORY,
  FORK_URL,
  RELEASES_URL,
  type AppRelease,
} from '@components/AppUpdateChecker/forkRelease';
import { showToast } from '@utils/showToast';
import { MoreHeader } from './components/MoreHeader';
import { AboutScreenProps } from '@navigators/types';
import Config from '@env';

const GIT_HASH = Config.GIT_HASH;
const RELEASE_DATE = Config.RELEASE_DATE;
const BUILD_TYPE = Config.BUILD_TYPE;

const AboutScreen = ({ navigation }: AboutScreenProps) => {
  const theme = useTheme();
  const [checking, setChecking] = useState(false);
  const [update, setUpdate] = useState<AppRelease | null>(null);

  async function checkForUpdates() {
    if (checking) return;
    setChecking(true);
    try {
      const release = await checkForForkUpdate();
      setUpdate(release);
      if (!release) showToast(getString('aboutScreen.upToDate'));
    } catch {
      showToast(getString('aboutScreen.updateCheckFailed'));
    } finally {
      setChecking(false);
    }
  }

  function getBuildName() {
    if (!GIT_HASH || !RELEASE_DATE || !BUILD_TYPE) {
      return `Custom build ${version}`;
    } else {
      const localDateTime = isNaN(Number(RELEASE_DATE))
        ? RELEASE_DATE
        : new Date(Number(RELEASE_DATE)).toLocaleString();
      if (BUILD_TYPE === 'Release') {
        return `${BUILD_TYPE} ${version} (${localDateTime})`;
      }
      return `${BUILD_TYPE} ${version} (${localDateTime}) Commit: ${GIT_HASH}`;
    }
  }
  const buildName = FORK_REPOSITORY
    ? `${getBuildName()} · ${DeviceInfo.getBuildNumber()}`
    : getBuildName();
  const repositoryUrl = FORK_REPOSITORY
    ? FORK_URL
    : 'https://github.com/lnreader/lnreader';
  const releaseUrl = FORK_REPOSITORY
    ? RELEASES_URL
    : `${repositoryUrl}/releases/tag/v${version}`;
  return (
    <SafeAreaView excludeTop>
      <MoreHeader
        title={getString('common.about')}
        navigation={navigation}
        theme={theme}
        goBack={true}
      />
      <ScrollView style={styles.flex}>
        <List.Section>
          <List.Item
            title={getString('aboutScreen.version')}
            description={buildName}
            theme={theme}
            onPress={() => {
              setStringAsync(buildName);
            }}
          />
          {FORK_REPOSITORY && (
            <List.Item
              title={
                checking
                  ? getString('aboutScreen.checkingUpdates')
                  : getString('aboutScreen.checkUpdates')
              }
              description={FORK_REPOSITORY}
              onPress={checkForUpdates}
              theme={theme}
            />
          )}
          {update && (
            <List.Item
              title={getString('aboutScreen.downloadApk')}
              description={update.name}
              onPress={() => openApk(update.downloadUrl)}
              theme={theme}
            />
          )}
          <List.Item
            title={getString('aboutScreen.whatsNew')}
            onPress={() => Linking.openURL(releaseUrl)}
            theme={theme}
          />
          <List.Divider theme={theme} />
          <List.Item
            title={getString('aboutScreen.website')}
            description="https://lnreader.app"
            onPress={() => Linking.openURL('https://lnreader.app')}
            theme={theme}
          />
          <List.Item
            title={getString('aboutScreen.discord')}
            description="https://discord.gg/QdcWN4MD63"
            onPress={() => Linking.openURL('https://discord.gg/QdcWN4MD63')}
            theme={theme}
          />
          <List.Item
            title={getString('aboutScreen.github')}
            description={repositoryUrl}
            onPress={() => Linking.openURL(repositoryUrl)}
            theme={theme}
          />
          <List.Item
            title={getString('aboutScreen.plugins')}
            description="https://github.com/lnreader/lnreader-plugins"
            onPress={() =>
              Linking.openURL('https://github.com/lnreader/lnreader-plugins')
            }
            theme={theme}
          />
          <List.Item
            title={getString('aboutScreen.helpTranslate')}
            description="https://crowdin.com/project/lnreader"
            onPress={() =>
              Linking.openURL('https://crowdin.com/project/lnreader')
            }
            theme={theme}
          />
        </List.Section>
      </ScrollView>
    </SafeAreaView>
  );
};

export default AboutScreen;

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
