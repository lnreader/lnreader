import { History } from '@database/types';
import { convertDateToISOString } from '@database/utils/convertDateToISOString';
import { DateFormat, formatDate } from '@utils/dateFormat';

export type HistoryEntry =
  | {
      key: string;
      title: string;
      type: 'header';
    }
  | {
      history: History;
      key: string;
      type: 'chapter';
    };

/**
 * Flattens the history into one list with a date header before each day.
 * Expects `history` as the query returns it: latest first, one chapter per
 * novel.
 */
export const buildHistoryEntries = (
  history: readonly History[],
  dateFormat: DateFormat,
  relativeTimestamps: boolean,
): HistoryEntry[] => {
  const historyByDate = new Map<string, History[]>();

  history.forEach(item => {
    if (!item.readTime) return;
    const date = convertDateToISOString(item.readTime);
    const sameDate = historyByDate.get(date);
    if (sameDate) {
      sameDate.push(item);
    } else {
      historyByDate.set(date, [item]);
    }
  });

  return Array.from(historyByDate).flatMap(([date, items]): HistoryEntry[] => [
    {
      key: `date-${date}`,
      title: formatDate(date, dateFormat, relativeTimestamps),
      type: 'header',
    },
    ...items.map(
      item =>
        ({
          history: item,
          key: `novel-${item.novelId}`,
          type: 'chapter',
        }) as const,
    ),
  ]);
};
