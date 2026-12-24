import { Platform } from 'react-native';

// Android's loadUrl can replace the package name on the initial navigation.
// WebView controls the headers of subsequent page requests.
export const pluginWebViewSource = (uri: string) =>
  Platform.OS === 'android'
    ? { uri, headers: { 'X-Requested-With': '' } }
    : { uri };
