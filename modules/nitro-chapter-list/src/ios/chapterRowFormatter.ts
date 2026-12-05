import type { ChapterRowFormat } from '../fabric/ChapterListViewNativeComponent';
import type { ChapterRow } from '../specs/ChapterListStore.nitro';

/**
 * JS port of Android's ChapterRowFormatter
 * Same relative dates within six days, dayjs tokens and " •  " joins
 */

export const SUBTITLE_SEPARATOR = ' •  ';
const DAY_MS = 24 * 60 * 60 * 1000;

const localDay = (epochMs: number) => {
  const date = new Date(epochMs);
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS,
  );
};

const formatPattern = (
  pattern: string,
  date: Date,
  monthsShort: readonly string[],
) => {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith('YYYY', i)) {
      out += String(year).padStart(4, '0');
      i += 4;
    } else if (pattern.startsWith('YY', i)) {
      out += String(year).slice(-2);
      i += 2;
    } else if (pattern.startsWith('MMM', i)) {
      out += monthsShort[month] ?? String(month + 1);
      i += 3;
    } else if (pattern.startsWith('MM', i)) {
      out += String(month + 1).padStart(2, '0');
      i += 2;
    } else if (pattern.startsWith('DD', i)) {
      out += String(day).padStart(2, '0');
      i += 2;
    } else {
      out += pattern[i++];
    }
  }
  return out;
};

export const createChapterRowFormatter = (
  format: ChapterRowFormat,
  now: () => number = Date.now,
) => {
  let shortDate: Intl.DateTimeFormat | undefined;
  const formatShortDate = (epochMs: number) => {
    try {
      shortDate ??= new Intl.DateTimeFormat(format.locale, {
        dateStyle: 'short',
      });
      return shortDate.format(new Date(epochMs));
    } catch {
      return new Date(epochMs).toLocaleDateString();
    }
  };

  const releaseDate = (epochMs: number) => {
    const day = localDay(epochMs);
    const offset = day - localDay(now());
    if (format.relativeDates && offset >= -6 && offset <= 6) {
      const weekday = new Date(epochMs).getDay();
      if (offset === 0) return format.sameDay;
      if (offset === -1) return format.lastDay;
      if (offset === 1) return format.nextDay;
      const label =
        offset < 0 ? format.lastWeek[weekday] : format.nextWeek[weekday];
      if (label !== undefined) return label;
    }
    if (format.dateFormat === 'default') {
      return formatShortDate(epochMs);
    }
    return formatPattern(
      format.dateFormat,
      new Date(epochMs),
      format.monthsShort,
    );
  };

  const releaseLabel = (row: ChapterRow) =>
    row.releaseTime !== undefined
      ? releaseDate(row.releaseTime)
      : row.releaseText;

  return {
    title: (row: ChapterRow) =>
      format.showChapterTitles
        ? row.name
        : format.chapterTitleTemplate.replace('%{num}', row.numberText),
    subtitle: (row: ChapterRow) => {
      const parts: string[] = [];
      const release = releaseLabel(row);
      if (release) parts.push(release);
      if (row.scanlator) parts.push(row.scanlator);
      if (row.unread && row.progress > 0) {
        parts.push(
          format.progressTemplate.replace('%{progress}', String(row.progress)),
        );
      }
      return parts.join(SUBTITLE_SEPARATOR);
    },
    /** Reader drawer subtitle, just the release date */
    releaseLabel,
  };
};

export type ChapterRowFormatter = ReturnType<typeof createChapterRowFormatter>;
