import { formatException } from './formatException';

export const MAX_RECENT_ERRORS = 20;
export const MAX_ERROR_ENTRY_CHARS = 2000;

const TRUNCATION_SUFFIX = '... [truncated]';

type RecentErrorEntry = {
  source: string;
  timestamp: string;
  details: string;
  count: number;
};

const recentErrors: RecentErrorEntry[] = [];

const truncateDetails = (details: string): string => {
  if (details.length <= MAX_ERROR_ENTRY_CHARS) {
    return details;
  }
  const headLength = Math.max(
    0,
    MAX_ERROR_ENTRY_CHARS - TRUNCATION_SUFFIX.length,
  );
  return `${details.slice(0, headLength)}${TRUNCATION_SUFFIX}`;
};

export const recordNonFatalError = (source: string, error: unknown): void => {
  try {
    const formatted = formatException(error);
    if (!formatted) return;

    const details = truncateDetails(formatted);
    const timestamp = new Date().toISOString();
    const latest = recentErrors[recentErrors.length - 1];

    if (latest && latest.source === source && latest.details === details) {
      latest.count += 1;
      latest.timestamp = timestamp;
      return;
    }

    recentErrors.push({ source, timestamp, details, count: 1 });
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
    return `[${entry.timestamp}] (${entry.source}${countSuffix})\n${entry.details}`;
  });

export const clearRecentNonFatalErrors = (): void => {
  recentErrors.length = 0;
};
