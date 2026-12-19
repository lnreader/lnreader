import {
  clearRecentNonFatalErrors,
  getRecentNonFatalErrors,
  MAX_ERROR_ENTRY_CHARS,
  MAX_RECENT_ERRORS,
  recordNonFatalError,
} from '../recentErrors';

describe('recentErrors', () => {
  beforeEach(() => {
    clearRecentNonFatalErrors();
  });

  it('records error message and stack trace with source and timestamp', () => {
    const error = new Error('Cannot convert undefined value to object');
    recordNonFatalError('reader.infiniteScroll', error);

    const entries = getRecentNonFatalErrors();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatch(
      /^\[\d{4}-\d{2}-\d{2}T.*Z\] \(reader\.infiniteScroll\)\nCannot convert undefined value to object/,
    );
  });

  it('ignores null and undefined errors', () => {
    recordNonFatalError('reader.infiniteScroll', undefined);
    recordNonFatalError('reader.infiniteScroll', null);

    expect(getRecentNonFatalErrors()).toEqual([]);
  });

  it('deduplicates consecutive identical errors with a repeat count', () => {
    const error = new Error('Network timeout');
    recordNonFatalError('reader.infiniteScroll', error);
    recordNonFatalError('reader.infiniteScroll', error);
    recordNonFatalError('reader.infiniteScroll', error);

    const entries = getRecentNonFatalErrors();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toContain('(reader.infiniteScroll, x3)');
    expect(entries[0]).toContain('Network timeout');
  });

  it('does not deduplicate errors from different sources', () => {
    const error = new Error('Network timeout');
    recordNonFatalError('reader.infiniteScroll', error);
    recordNonFatalError('reader.loadChapter', error);

    expect(getRecentNonFatalErrors()).toHaveLength(2);
  });

  it('evicts the oldest entries once MAX_RECENT_ERRORS is exceeded', () => {
    for (let i = 0; i < MAX_RECENT_ERRORS + 5; i++) {
      recordNonFatalError('reader.loadChapter', `error-${i}`);
    }

    const entries = getRecentNonFatalErrors();
    expect(entries).toHaveLength(MAX_RECENT_ERRORS);
    expect(entries[0]).toContain('error-5');
    expect(entries[entries.length - 1]).toContain(
      `error-${MAX_RECENT_ERRORS + 4}`,
    );
  });

  it('truncates oversized error entries to MAX_ERROR_ENTRY_CHARS including header', () => {
    const huge = 'x'.repeat(MAX_ERROR_ENTRY_CHARS + 500);
    recordNonFatalError('reader.loadChapter', huge);

    const entries = getRecentNonFatalErrors();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toContain('... [truncated]');
    expect(entries[0].length).toBeLessThanOrEqual(MAX_ERROR_ENTRY_CHARS);
  });

  it('does not deduplicate distinct oversized errors sharing the same prefix', () => {
    const sharedPrefix = 'a'.repeat(MAX_ERROR_ENTRY_CHARS);
    recordNonFatalError('reader.loadChapter', `${sharedPrefix}-first`);
    recordNonFatalError('reader.loadChapter', `${sharedPrefix}-second`);

    expect(getRecentNonFatalErrors()).toHaveLength(2);
  });

  it('never throws on hostile error values', () => {
    const nullProto = Object.create(null);
    const throwingToString = {
      toString() {
        throw new Error('cannot stringify');
      },
    };

    expect(() => recordNonFatalError('js.unhandled', nullProto)).not.toThrow();
    expect(() =>
      recordNonFatalError('js.unhandled', throwingToString),
    ).not.toThrow();
    expect(getRecentNonFatalErrors()).toEqual([]);
  });
});
