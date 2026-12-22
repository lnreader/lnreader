import { getString } from '@i18n/translations';
import {
  sanitizeOriginalHtml,
  sanitizeTranslationHtml,
} from '@utils/chapterHtml';

const PLUGIN_ISSUE_REPORT_URL =
  'https://github.com/lnreader/lnreader-plugins/issues/new';

/** Custom scheme intercepted by the reader WebView to re-fetch the chapter. */
export const CHAPTER_REFRESH_URL = 'lnreader://refresh-chapter';

export const isPluginIssueReportUrl = (url: string): boolean =>
  url === PLUGIN_ISSUE_REPORT_URL ||
  url.startsWith(`${PLUGIN_ISSUE_REPORT_URL}?`);

export const isChapterRefreshUrl = (url: string): boolean =>
  url === CHAPTER_REFRESH_URL;

const htmlEntities = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    character => htmlEntities[character as keyof typeof htmlEntities],
  );

const getPluginIssueReportUrl = (
  pluginId: string,
  novelName: string,
  chapterName: string,
): string => {
  const title = `[${pluginId}] Empty chapter: ${novelName} — ${chapterName}`;

  return `${PLUGIN_ISSUE_REPORT_URL}?template=report_issue.yml&title=${encodeURIComponent(
    title,
  )}`;
};

export const sanitizeChapterText = (
  pluginId: string,
  novelName: string,
  chapterName: string,
  html: string,
  translation = false,
): string => {
  const text = translation
    ? sanitizeTranslationHtml(html)
    : sanitizeOriginalHtml(html, pluginId === 'local');

  return (
    text ||
    getString('readerScreen.emptyChapterMessage', {
      pluginId: escapeHtml(pluginId),
      novelName: escapeHtml(novelName),
      chapterName: escapeHtml(chapterName),
      reportUrl: escapeHtml(
        getPluginIssueReportUrl(pluginId, novelName, chapterName),
      ),
      refreshUrl: CHAPTER_REFRESH_URL,
    })
  );
};
