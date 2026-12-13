import React, { useCallback, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { ProgressBar } from 'react-native-paper';
import WebView from 'react-native-webview';

import { Appbar } from '@components';
import { useTheme } from '@hooks/persisted';
import { getUserAgent } from '@hooks/persisted/useUserAgent';
import { getString } from '@i18n/translations';
import { AuthenticationResult } from '@services/Trackers';
import {
  getNovelUpdatesSession,
  NOVEL_UPDATES_LOGIN_URL,
} from '@services/Trackers/novelUpdates';

interface NovelUpdatesLoginModalProps {
  visible: boolean;
  onDismiss: () => void;
  onLogin: (auth: AuthenticationResult) => void;
}

const source = { uri: NOVEL_UPDATES_LOGIN_URL };

type LoginContentProps = Omit<NovelUpdatesLoginModalProps, 'visible'>;

const NovelUpdatesLoginContent: React.FC<LoginContentProps> = ({
  onDismiss,
  onLogin,
}) => {
  const theme = useTheme();
  const [progress, setProgress] = useState(0);
  const finished = useRef(false);

  const checkSession = useCallback(async () => {
    if (finished.current) {
      return;
    }
    const session = await getNovelUpdatesSession().catch(() => undefined);
    if (session && !finished.current) {
      finished.current = true;
      onLogin(session);
    }
  }, [onLogin]);

  return (
    <Modal
      visible
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onDismiss}
    >
      <View style={[styles.flex, { backgroundColor: theme.background }]}>
        <Appbar
          mode="small"
          title={getString('trackingScreen.novelUpdatesLoginTitle')}
          handleGoBack={onDismiss}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.onSurfaceVariant }]}>
          {getString('trackingScreen.novelUpdatesLoginHint')}
        </Text>
        <ProgressBar
          color={theme.primary}
          progress={progress}
          visible={progress !== 1}
        />
        <WebView
          source={source}
          /* Cloudflare binds its clearance cookie to this user agent, and the tracker's requests send the same one. */
          userAgent={getUserAgent()}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          setSupportMultipleWindows={false}
          onLoadEnd={checkSession}
          onLoadProgress={({ nativeEvent }) =>
            setProgress(nativeEvent.progress)
          }
        />
      </View>
    </Modal>
  );
};

const NovelUpdatesLoginModal: React.FC<NovelUpdatesLoginModalProps> = ({
  visible,
  ...props
}) => (visible ? <NovelUpdatesLoginContent {...props} /> : null);

export default NovelUpdatesLoginModal;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hint: {
    fontSize: 14,
    paddingBottom: 8,
    paddingHorizontal: 16,
  },
});
