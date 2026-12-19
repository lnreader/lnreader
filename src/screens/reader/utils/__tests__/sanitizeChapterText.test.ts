import { getString } from '@i18n/translations';

import {
  CHAPTER_REFRESH_URL,
  isChapterRefreshUrl,
  isPluginIssueReportUrl,
  sanitizeChapterText,
} from '../sanitizeChapterText';

jest.mock('@i18n/translations', () => ({
  getString: jest.fn(
    (
      _key: string,
      options: {
        pluginId: string;
        novelName: string;
        chapterName: string;
        reportUrl: string;
        refreshUrl: string;
      },
    ) =>
      [
        options.pluginId,
        options.novelName,
        options.chapterName,
        options.reportUrl,
        options.refreshUrl,
      ].join('|'),
  ),
}));

const mockGetString = jest.mocked(getString);

describe('sanitizeChapterText', () => {
  it('sanitizes and returns chapter content when the plugin provides it', () => {
    expect(
      sanitizeChapterText(
        'plugin.test',
        'Novel',
        'Chapter 1',
        '<p>Content</p><script>alert("no")</script>',
      ),
    ).toBe('<p>Content</p>');
    expect(mockGetString).not.toHaveBeenCalled();
  });

  it('provides a safe, prefilled plugin report when no content remains', () => {
    const result = sanitizeChapterText(
      'plugin.test',
      'A <Novel>',
      'Chapter 1 & "After"',
      '<script>alert("no")</script>',
    );

    expect(mockGetString).toHaveBeenCalledWith(
      'readerScreen.emptyChapterMessage',
      expect.objectContaining({
        pluginId: 'plugin.test',
        novelName: 'A &lt;Novel&gt;',
        chapterName: 'Chapter 1 &amp; &quot;After&quot;',
        refreshUrl: CHAPTER_REFRESH_URL,
      }),
    );
    expect(result).toContain(
      'template=report_issue.yml&amp;title=%5Bplugin.test%5D%20Empty%20chapter%3A%20A%20%3CNovel%3E%20%E2%80%94%20Chapter%201%20%26%20%22After%22',
    );
    expect(result).toContain(CHAPTER_REFRESH_URL);
  });
});

describe('isPluginIssueReportUrl', () => {
  it('only matches the plugin issue form', () => {
    expect(
      isPluginIssueReportUrl(
        'https://github.com/lnreader/lnreader-plugins/issues/new?template=report_issue.yml',
      ),
    ).toBe(true);
    expect(
      isPluginIssueReportUrl(
        'https://github.com/lnreader/lnreader-plugins/issues/new-malicious',
      ),
    ).toBe(false);
  });
});

describe('isChapterRefreshUrl', () => {
  it('matches the refresh-chapter custom scheme', () => {
    expect(isChapterRefreshUrl(CHAPTER_REFRESH_URL)).toBe(true);
    expect(isChapterRefreshUrl('lnreader://refresh-chapter?x=1')).toBe(false);
    expect(isChapterRefreshUrl('https://example.com')).toBe(false);
  });
});

it('reserves dual layout classes for reader output and imported books', () => {
  const source =
    '<p class="verse translated-text">A</p><p class="original-text">B</p>';
  expect(sanitizeChapterText('plugin', 'Novel', 'Chapter', source)).toBe(
    '<p class="verse">A</p><p>B</p>',
  );
  expect(sanitizeChapterText('local', 'Novel', 'Chapter', source)).toBe(source);
  expect(sanitizeChapterText('plugin', 'Novel', 'Chapter', source, true)).toBe(
    source,
  );
});
