/** Custom scheme intercepted by the reader WebView to re-fetch the chapter. */
export const CHAPTER_REFRESH_URL = 'lnreader://refresh-chapter';

/** What `fetchChapter` returns as the text when the source isn't installed. */
export const isUnknownPluginText = (html: string): boolean =>
  /^Unknown plugin: \S+$/.test(html);

/**
 * Whether sanitized HTML stands in for a chapter that has no text. A chapter
 * of its own can't contain the link, because sanitizing drops the scheme.
 */
export const isEmptyChapterHtml = (html: string): boolean =>
  html.includes(CHAPTER_REFRESH_URL) || isUnknownPluginText(html);
