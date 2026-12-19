import { formatException } from './formatException';

export const MAX_RECENT_ERRORS = 20;
export const MAX_ERROR_ENTRY_CHARS = 2000;

export type NonFatalErrorSource =
  | 'js.unhandled'
  | 'reader.infiniteScroll'
  | 'reader.loadChapter'
  | 'reader.ttsTransition'
  | 'reader.webViewRecovery';

const TRUNCATION_SUFFIX = '... [truncated]';
const FINGERPRINT_SLICE_CHARS = 256;

type RecentErrorEntry = {
  source: NonFatalErrorSource;
  timestamp: string;
  details: string;
  truncated: boolean;
  fingerprint: string;
  count: number;
};

const recentErrors: RecentErrorEntry[] = [];

const buildFingerprint = (formatted: string): string =>
  `${formatted.length}:${formatted.slice(0, FINGERPRINT_SLICE_CHARS)}:${formatted.slice(-FINGERPRINT_SLICE_CHARS)}`;

const formatBoundedDetails = (
  details: string,
  wasTruncated: boolean,
  maxChars: number,
): string => {
  if (!wasTruncated && details.length <= maxChars) {
    return details;
  }
  if (maxChars <= TRUNCATION_SUFFIX.length) {
    return details.slice(0, maxChars);
  }
  return `${details.slice(0, maxChars - TRUNCATION_SUFFIX.length)}${TRUNCATION_SUFFIX}`;
};

export const recordNonFatalError = (
  source: NonFatalErrorSource,
  error: unknown,
): void => {
  try {
    const formatted = formatException(error);
    if (!formatted) return;

    const fingerprint = buildFingerprint(formatted);
    const timestamp = new Date().toISOString();
    const latest = recentErrors[recentErrors.length - 1];

    if (
      latest &&
      latest.source === source &&
      latest.fingerprint === fingerprint
    ) {
      latest.count += 1;
      latest.timestamp = timestamp;
      return;
    }

    recentErrors.push({
      source,
      timestamp,
      details: formatted.slice(0, MAX_ERROR_ENTRY_CHARS),
      truncated: formatted.length > MAX_ERROR_ENTRY_CHARS,
      fingerprint,
      count: 1,
    });
    if (recentErrors.length > MAX_RECENT_ERRORS) {
      recentErrors.splice(0, recentErrors.length - MAX_RECENT_ERRORS);
    }
  } catch {
    // Diagnostic recording must never break caller error handling.
  }
};

export const getRecentNonFatalErrors = (): string[] =>
  recentErrors.map(entry => {
    const countSuffix = entry.count > 1 ? `, x${entry.count}` : '';
    const header = `[${entry.timestamp}] (${entry.source}${countSuffix})\n`;
    const maxDetailsChars = Math.max(0, MAX_ERROR_ENTRY_CHARS - header.length);
    const body = formatBoundedDetails(
      entry.details,
      entry.truncated,
      maxDetailsChars,
    );
    return `${header}${body}`.slice(0, MAX_ERROR_ENTRY_CHARS);
  });

export const clearRecentNonFatalErrors = (): void => {
  recentErrors.length = 0;
};
