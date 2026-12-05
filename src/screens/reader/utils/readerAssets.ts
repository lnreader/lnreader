import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

/*
 * WKWebView blocks file:// and Metro subresources, so iOS inlines them
 * Reader assets come from ReaderAssets.bundle, copied in at prebuild
 * Other files, like plugin CSS/JS and images, come from disk
 * Unreadable files are dropped, like a failed load
 */
const FILE_REFERENCE =
  /<link rel="stylesheet" href="((?:file:|http:\/\/localhost:8081\/)[^"]+)">|<script src="((?:file:|http:\/\/localhost:8081\/)[^"]+)"><\/script>|(src=|url\()(["'])(file:[^"']+)\4/g;
const READER_ASSET =
  /^(?:file:\/\/\/android_asset|http:\/\/localhost:8081\/assets)\/(.+)/;
const MIME_TYPES: Record<string, string> = {
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  webp: 'image/webp',
};

const readFile = (uri: string, base64: boolean) => {
  try {
    const asset = READER_ASSET.exec(uri)?.[1];
    const file = asset
      ? new File(Paths.bundle, 'ReaderAssets.bundle', asset)
      : new File(uri);
    return base64 ? file.base64Sync() : file.textSync();
  } catch {
    return undefined;
  }
};

// Bundled assets never change at runtime
const bundledAssets = new Map<string, string | undefined>();

const read = (uri: string, base64 = false) => {
  if (!READER_ASSET.test(uri)) return readFile(uri, base64);
  const key = `${base64}:${uri}`;
  if (!bundledAssets.has(key)) bundledAssets.set(key, readFile(uri, base64));
  return bundledAssets.get(key);
};

const dataUri = (uri: string) => {
  const content = read(uri, true);
  if (content === undefined) return '';
  const extension = uri.split('.').pop()?.toLowerCase() ?? '';
  return `data:${MIME_TYPES[extension] ?? 'application/octet-stream'};base64,${content}`;
};

const inline = (html: string) =>
  html.replace(
    FILE_REFERENCE,
    (
      _,
      css?: string,
      js?: string,
      prefix?: string,
      quote?: string,
      uri = '',
    ) => {
      if (css) {
        const content = read(css);
        return content === undefined ? '' : `<style>${content}</style>`;
      }
      if (js) {
        const content = read(js);
        return content === undefined
          ? ''
          : `<script>${content.replace(/<\/script/gi, '<\\/script')}</script>`;
      }
      return `${prefix}${quote}${dataUri(uri)}${quote}`;
    },
  );

/** Reader HTML the platform's WebView can load */
export const inlineReaderAssets = (html: string) =>
  Platform.OS === 'ios' ? inline(html) : html;
