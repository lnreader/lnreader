import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import WebView, { WebViewMessageEvent } from 'react-native-webview';
import { ProgressBar } from 'react-native-paper';

import { Appbar } from '@components';
import { useTheme } from '@hooks/persisted';
import { getUserAgent } from '@hooks/persisted/useUserAgent';
import { pluginWebViewSource } from '@plugins/helpers/pluginWebViewSource';
import { getString } from '@i18n/translations';
import {
  ChallengeVerificationRequest,
  completeChallengeVerification,
  subscribeChallengeVerification,
} from '@plugins/helpers/challengeVerification';

/**
 * Reports, once a second and after every load, whether the page is still a
 * check. Titles are Cloudflare's own; the element ids are on its challenge
 * pages only (Turnstile boxes on ordinary pages do not count).
 */
const buildStateScript = (id: number) => `
  (function() {
    if (window.__lnrSiteCheckWatch) { window.__lnrSiteCheckWatch(); return; }
    var titles = ['just a moment...', 'attention required! | cloudflare',
      'one moment...', 'un instant...', 'bot verification'];
    function report() {
      var title = (document.title || '').trim().toLowerCase();
      var challenge = titles.indexOf(title) !== -1 ||
        /\\bcloudflare\\b/.test(title) ||
        !!document.querySelector('#challenge-form, #challenge-stage, #challenge-running, #cf-challenge-running');
      window.ReactNativeWebView.postMessage(JSON.stringify({
        id: ${id},
        url: window.location.href,
        ready: document.readyState === 'complete',
        challenge: challenge
      }));
    }
    window.__lnrSiteCheckWatch = report;
    setInterval(report, 1000);
    report();
  })();
  true;
`;

type PageState = {
  id?: number;
  url?: string;
  ready?: boolean;
  challenge?: boolean;
};

const sameOrigin = (url: string | undefined, origin: string) => {
  try {
    return !!url && new URL(url).origin === origin;
  } catch {
    return false;
  }
};

const ChallengeVerificationHost = () => {
  const theme = useTheme();
  const [request, setRequest] = useState<ChallengeVerificationRequest | null>(
    null,
  );
  const [progress, setProgress] = useState(0);
  const webViewRef = useRef<WebView<object> | null>(null);

  useEffect(() => subscribeChallengeVerification(setRequest), []);

  const close = useCallback(() => {
    if (request) {
      completeChallengeVerification(request.id, false);
    }
  }, [request]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (!request) {
        return;
      }
      let state: PageState;
      try {
        state = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      if (
        state.id === request.id &&
        state.ready === true &&
        state.challenge === false &&
        sameOrigin(state.url, request.origin)
      ) {
        completeChallengeVerification(request.id, true);
      }
    },
    [request],
  );

  const injectWatcher = useCallback(() => {
    if (request) {
      webViewRef.current?.injectJavaScript(buildStateScript(request.id));
    }
  }, [request]);

  const source = useMemo(
    () => (request ? pluginWebViewSource(request.url) : undefined),
    [request],
  );

  if (!request || !source) {
    return null;
  }

  const site = new URL(request.origin).host;

  return (
    <Modal
      visible
      animationType="slide"
      statusBarTranslucent
      onRequestClose={close}
    >
      <View style={[styles.flex, { backgroundColor: theme.background }]}>
        <Appbar
          mode="small"
          title={getString('webview.siteCheckTitle')}
          handleGoBack={close}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.onSurfaceVariant }]}>
          {getString('webview.siteCheckHint', { site })}
        </Text>
        <ProgressBar
          color={theme.primary}
          progress={progress}
          visible={progress !== 1}
        />
        <WebView<object>
          key={request.id}
          ref={webViewRef}
          source={source}
          userAgent={request.userAgent || getUserAgent()}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          setSupportMultipleWindows={false}
          onLoadEnd={injectWatcher}
          onLoadProgress={({ nativeEvent }) =>
            setProgress(nativeEvent.progress)
          }
          onMessage={handleMessage}
        />
      </View>
    </Modal>
  );
};

export default ChallengeVerificationHost;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hint: {
    fontSize: 14,
    paddingBottom: 8,
    paddingHorizontal: 16,
  },
});
