import React, { RefObject, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Keyboard,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButtonV2 } from '@components';
import { getString } from '@i18n/translations';
import { ThemeColors } from '@theme/types';
import WebView from 'react-native-webview';

import { parseAddress } from '../utils';

interface AppbarProps {
  title: string;
  currentUrl: string;
  theme: ThemeColors;
  canGoBack: boolean;
  canGoForward: boolean;
  webView: RefObject<WebView<object> | null>;
  setMenuVisible: (value: boolean) => void;
  goBack: () => void;
  navigateTo: (url: string) => void;
}

type EditorState = 'closed' | 'editing' | 'invalid';

const Appbar: React.FC<AppbarProps> = ({
  title,
  currentUrl,
  theme,
  canGoBack,
  canGoForward,
  webView,
  setMenuVisible,
  goBack,
  navigateTo,
}) => {
  const { top } = useSafeAreaInsets();

  const [editor, setEditor] = useState<EditorState>('closed');
  const editing = editor !== 'closed';
  // Seeded when editing starts so in-page navigations can't overwrite what the
  // user is typing.
  const [draft, setDraft] = useState(currentUrl);

  const startEditing = () => {
    setDraft(currentUrl);
    setEditor('editing');
  };

  const stopEditing = () => {
    setEditor('closed');
    Keyboard.dismiss();
  };

  const submit = () => {
    const url = parseAddress(draft);
    if (!url) {
      setEditor('invalid');
      return;
    }
    stopEditing();
    navigateTo(url);
  };

  return (
    <View
      style={[
        styles.container,
        { paddingTop: top, backgroundColor: theme.surface },
      ]}
    >
      <View style={styles.appbar}>
        {editing ? (
          // `onPressIn`, because blurring the address input unmounts this
          // button before a plain `onPress` would ever fire.
          <IconButtonV2
            name="arrow-left"
            color={theme.onSurface}
            onPressIn={stopEditing}
            padding={12}
            theme={theme}
          />
        ) : (
          <IconButtonV2
            name="close"
            color={theme.onSurface}
            onPress={goBack}
            padding={12}
            theme={theme}
          />
        )}
        {editing ? (
          <View style={styles.inputContainer}>
            <TextInput
              value={draft}
              onChangeText={text => {
                setDraft(text);
                setEditor('editing');
              }}
              onSubmitEditing={submit}
              // Pressing the submit button can blur the input after `submit`
              // has run, so read the latest state instead of this render's.
              onBlur={() =>
                setEditor(state => (state === 'invalid' ? state : 'closed'))
              }
              submitBehavior="submit"
              autoFocus
              selectTextOnFocus
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              keyboardType="url"
              returnKeyType="go"
              placeholder={getString('webview.enterUrl')}
              placeholderTextColor={theme.onSurfaceVariant}
              style={[
                styles.input,
                { color: theme.onSurface, backgroundColor: theme.surface2 },
              ]}
            />
            {editor === 'invalid' ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.error, { color: theme.error }]}
              >
                {getString('webview.invalidUrl')}
              </Text>
            ) : null}
          </View>
        ) : (
          <Pressable style={styles.titleContainer} onPress={startEditing}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: theme.onSurface }]}
            >
              {title}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.url, { color: theme.onSurfaceVariant }]}
            >
              {currentUrl}
            </Text>
          </Pressable>
        )}
        <View style={styles.iconContainer}>
          {editing ? (
            <IconButtonV2
              name="arrow-right"
              color={theme.onSurface}
              onPressIn={submit}
              padding={12}
              theme={theme}
            />
          ) : (
            <>
              <IconButtonV2
                name="arrow-left"
                color={theme.onSurface}
                disabled={!canGoBack}
                onPress={() => webView.current?.goBack()}
                padding={12}
                theme={theme}
              />
              <IconButtonV2
                name="arrow-right"
                color={theme.onSurface}
                disabled={!canGoForward}
                onPress={() => webView.current?.goForward()}
                padding={12}
                theme={theme}
              />
              <IconButtonV2
                name="dots-vertical"
                color={theme.onSurface}
                onPress={() => setMenuVisible(true)}
                padding={12}
                theme={theme}
              />
            </>
          )}
        </View>
      </View>
    </View>
  );
};

export default Appbar;

const styles = StyleSheet.create({
  appbar: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 64,
    paddingHorizontal: 4,
  },
  container: {
    width: '100%',
  },
  iconContainer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginLeft: 4,
  },
  error: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
    paddingHorizontal: 16,
  },
  input: {
    borderRadius: 20,
    fontSize: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  inputContainer: {
    flex: 1,
    marginHorizontal: 4,
    minWidth: 0,
  },
  title: {
    fontSize: 18,
    lineHeight: 24,
  },
  titleContainer: {
    flex: 1,
    justifyContent: 'center',
    minWidth: 0,
    paddingHorizontal: 8,
  },
  url: {
    fontSize: 12,
    lineHeight: 16,
  },
});
