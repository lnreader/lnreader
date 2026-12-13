import { useState } from 'react';
import { Image, ImageSourcePropType, StyleSheet, View } from 'react-native';
import { Provider } from 'react-native-paper';

import { getTracker, useTheme, useTracker } from '@hooks/persisted';
import { Appbar, ConfirmationDialog, List, SafeAreaView } from '@components';
import { TrackerSettingsScreenProps } from '@navigators/types';
import { getString } from '@i18n/translations';
import TrackerLoginDialog from './components/TrackerLoginDialog';
import NovelUpdatesLoginModal from './components/NovelUpdatesLoginModal';
import { authenticateWithCredentials as mangaUpdatesAuth } from '@services/Trackers/mangaUpdates';
import { authenticateWithCredentials as kitsuAuth } from '@services/Trackers/kitsu';
import { showToast } from '@utils/showToast';
import { AuthenticationResult } from '@services/Trackers';

const TrackerLogo = ({ source }: { source: ImageSourcePropType }) => (
  <Image source={source} style={styles.trackerLogo} fadeDuration={0} />
);

const aniListLogo = (
  <TrackerLogo source={require('../../../assets/anilist.png')} />
);
const myAnimeListLogo = (
  <TrackerLogo source={require('../../../assets/mal.png')} />
);
const mangaUpdatesLogo = (
  <TrackerLogo source={require('../../../assets/mangaupdates.png')} />
);
const kitsuLogo = <TrackerLogo source={require('../../../assets/kitsu.png')} />;
const novelUpdatesLogo = (
  <TrackerLogo source={require('../../../assets/novelupdates.png')} />
);

const TrackerScreen = ({ navigation }: TrackerSettingsScreenProps) => {
  const theme = useTheme();
  const { isTrackerAuthenticated, setTracker, removeTracker, getTrackerAuth } =
    useTracker();

  // Tracker Modal for logout confirmation
  const [logoutTrackerName, setLogoutTrackerName] = useState<string>('');
  const [visible, setVisible] = useState(false);
  const showModal = (trackerName: string) => {
    setLogoutTrackerName(trackerName);
    setVisible(true);
  };
  const hideModal = () => {
    setVisible(false);
    setLogoutTrackerName('');
  };

  // Credential-based Login Dialog (MangaUpdates, Kitsu)
  const [credentialLoginTracker, setCredentialLoginTracker] = useState<
    'MangaUpdates' | 'Kitsu' | null
  >(null);
  const showCredentialLogin = (tracker: 'MangaUpdates' | 'Kitsu') =>
    setCredentialLoginTracker(tracker);
  const hideCredentialLogin = () => setCredentialLoginTracker(null);

  const handleCredentialLogin = async (username: string, password: string) => {
    if (!credentialLoginTracker) {
      return;
    }

    try {
      let auth;
      if (credentialLoginTracker === 'MangaUpdates') {
        auth = await mangaUpdatesAuth(username, password);
      } else if (credentialLoginTracker === 'Kitsu') {
        auth = await kitsuAuth(username, password);
      } else {
        throw new Error('Unknown tracker');
      }

      setTracker(credentialLoginTracker, auth);
      hideCredentialLogin();
      showToast(`Successfully logged in to ${credentialLoginTracker}`);
    } catch (error) {
      if (error instanceof Error) {
        throw error; /* Let the dialog handle the error display */
      }
      throw new Error(`Failed to authenticate with ${credentialLoginTracker}`);
    }
  };

  const [novelUpdatesLogin, setNovelUpdatesLogin] = useState(false);
  const handleNovelUpdatesLogin = (auth: AuthenticationResult) => {
    setNovelUpdatesLogin(false);
    setTracker('NovelUpdates', auth);
    showToast('Successfully logged in to NovelUpdates');
  };

  // oxlint-disable-next-line react/purity
  const now = Date.now();
  const novelUpdatesExpired =
    isTrackerAuthenticated('NovelUpdates') &&
    !!getTrackerAuth('NovelUpdates')?.auth?.expiresAt &&
    new Date(getTrackerAuth('NovelUpdates')!.auth.expiresAt) < new Date(now);
  return (
    <SafeAreaView excludeTop>
      <Provider>
        <Appbar
          mode="small"
          title={getString('tracking')}
          handleGoBack={() => navigation.goBack()}
          theme={theme}
        />
        <View
          style={[
            { backgroundColor: theme.background },
            styles.flex1,
            styles.screenPadding,
          ]}
        >
          <List.Section>
            <List.SubHeader theme={theme}>
              {getString('trackingScreen.services')}
            </List.SubHeader>
            <List.Item
              title="AniList"
              left={aniListLogo}
              right={isTrackerAuthenticated('AniList') ? 'check' : undefined}
              onPress={async () => {
                if (isTrackerAuthenticated('AniList')) {
                  showModal('AniList');
                } else {
                  const auth = await getTracker('AniList').authenticate();
                  if (auth) {
                    setTracker('AniList', auth);
                  }
                }
              }}
              theme={theme}
            />
            <List.Item
              title="MyAnimeList"
              left={myAnimeListLogo}
              right={
                isTrackerAuthenticated('MyAnimeList') ? 'check' : undefined
              }
              onPress={async () => {
                if (isTrackerAuthenticated('MyAnimeList')) {
                  showModal('MyAnimeList');
                } else {
                  const auth = await getTracker('MyAnimeList').authenticate();
                  if (auth) {
                    setTracker('MyAnimeList', auth);
                  }
                }
              }}
              theme={theme}
            />
            <List.Item
              title="MangaUpdates"
              left={mangaUpdatesLogo}
              right={
                isTrackerAuthenticated('MangaUpdates') ? 'check' : undefined
              }
              onPress={() => {
                if (isTrackerAuthenticated('MangaUpdates')) {
                  showModal('MangaUpdates');
                } else {
                  showCredentialLogin('MangaUpdates');
                }
              }}
              theme={theme}
            />
            <List.Item
              title="Kitsu"
              left={kitsuLogo}
              right={isTrackerAuthenticated('Kitsu') ? 'check' : undefined}
              onPress={() => {
                if (isTrackerAuthenticated('Kitsu')) {
                  showModal('Kitsu');
                } else {
                  showCredentialLogin('Kitsu');
                }
              }}
              theme={theme}
            />
            <List.Item
              title="NovelUpdates"
              description={getString('trackingScreen.novelUpdatesDescription')}
              left={novelUpdatesLogo}
              right={
                isTrackerAuthenticated('NovelUpdates') ? 'check' : undefined
              }
              onPress={() => {
                if (isTrackerAuthenticated('NovelUpdates')) {
                  showModal('NovelUpdates');
                } else {
                  setNovelUpdatesLogin(true);
                }
              }}
              theme={theme}
            />
            <List.InfoItem
              title={getString('trackingScreen.info')}
              theme={theme}
            />
            {(isTrackerAuthenticated('MyAnimeList') &&
              getTrackerAuth('MyAnimeList')?.auth?.expiresAt &&
              getTrackerAuth('MyAnimeList')!.auth.expiresAt < new Date(now)) ||
            (isTrackerAuthenticated('Kitsu') &&
              getTrackerAuth('Kitsu')?.auth?.expiresAt &&
              getTrackerAuth('Kitsu')!.auth.expiresAt < new Date(now)) ||
            novelUpdatesExpired ? (
              <>
                <List.SubHeader theme={theme}>
                  {getString('common.settings')}
                </List.SubHeader>
                {isTrackerAuthenticated('MyAnimeList') &&
                  getTrackerAuth('MyAnimeList')?.auth?.expiresAt &&
                  getTrackerAuth('MyAnimeList')!.auth.expiresAt <
                    new Date(now) && (
                    <List.Item
                      title={
                        getString('trackingScreen.revalidate') + ' MyAnimeList'
                      }
                      onPress={async () => {
                        const trackerAuth = getTrackerAuth('MyAnimeList');
                        const revalidate =
                          getTracker('MyAnimeList')?.revalidate;
                        if (revalidate && trackerAuth) {
                          const auth = await revalidate(trackerAuth.auth);
                          setTracker('MyAnimeList', auth);
                        }
                      }}
                      theme={theme}
                    />
                  )}
                {isTrackerAuthenticated('Kitsu') &&
                  getTrackerAuth('Kitsu')?.auth?.expiresAt &&
                  getTrackerAuth('Kitsu')!.auth.expiresAt < new Date(now) && (
                    <List.Item
                      title={getString('trackingScreen.revalidate') + ' Kitsu'}
                      onPress={async () => {
                        const trackerAuth = getTrackerAuth('Kitsu');
                        const revalidate = getTracker('Kitsu')?.revalidate;
                        if (revalidate && trackerAuth) {
                          try {
                            const auth = await revalidate(trackerAuth.auth);
                            setTracker('Kitsu', auth);
                            showToast('Successfully refreshed Kitsu session');
                          } catch {
                            showToast(
                              'Failed to refresh Kitsu session. Please log in again.',
                            );
                            removeTracker('Kitsu');
                          }
                        }
                      }}
                      theme={theme}
                    />
                  )}
                {novelUpdatesExpired && (
                  <List.Item
                    title={
                      getString('trackingScreen.revalidate') + ' NovelUpdates'
                    }
                    onPress={async () => {
                      try {
                        const auth = await getTracker('NovelUpdates')
                          .revalidate!(getTrackerAuth('NovelUpdates')!.auth);
                        setTracker('NovelUpdates', auth);
                      } catch {
                        removeTracker('NovelUpdates');
                        setNovelUpdatesLogin(true);
                      }
                    }}
                    theme={theme}
                  />
                )}
              </>
            ) : null}
          </List.Section>

          <ConfirmationDialog
            title={getString('common.logout')}
            message={getString('trackingScreen.logOutMessage', {
              name: logoutTrackerName,
            })}
            visible={visible}
            confirmLabel={getString('common.logout')}
            confirmTone="danger"
            onConfirm={() => {
              removeTracker(logoutTrackerName as any);
              hideModal();
            }}
            onDismiss={hideModal}
          />
          <TrackerLoginDialog
            visible={credentialLoginTracker !== null}
            trackerName={credentialLoginTracker || ''}
            onDismiss={hideCredentialLogin}
            onSubmit={handleCredentialLogin}
            usernameLabel={
              credentialLoginTracker === 'Kitsu' ? 'Email' : 'Username'
            }
          />
          <NovelUpdatesLoginModal
            visible={novelUpdatesLogin}
            onDismiss={() => setNovelUpdatesLogin(false)}
            onLogin={handleNovelUpdatesLogin}
          />
        </View>
      </Provider>
    </SafeAreaView>
  );
};

export default TrackerScreen;

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  screenPadding: {
    paddingVertical: 8,
  },
  trackerLogo: {
    width: 32,
    height: 32,
    resizeMode: 'contain',
    borderRadius: 4,
  },
});
