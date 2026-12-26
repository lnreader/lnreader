import { History } from '@database/types';
import { buildHistoryEntries } from '../buildHistoryEntries';

const chapter = (novelId: number, readTime: string | null) =>
  ({ id: novelId * 100, novelId, readTime }) as History;

const summarize = (history: History[]) =>
  buildHistoryEntries(history, 'YYYY-MM-DD', false).map(entry =>
    entry.type === 'header' ? entry.title : entry.history.novelId,
  );

describe('buildHistoryEntries', () => {
  it('puts one date header before the entries of each day, in order', () => {
    expect(
      summarize([
        chapter(5, '2024-05-02 21:00:00'),
        chapter(2, '2024-05-02 09:00:00'),
        chapter(9, '2024-04-30 23:59:59'),
      ]),
    ).toEqual(['2024-05-02', 5, 2, '2024-04-30', 9]);
  });

  it('leaves out entries without a read time and their date header', () => {
    expect(summarize([chapter(1, null)])).toEqual([]);
  });

  it('keeps the key of a novel when another entry is removed', () => {
    const removed = chapter(1, '2024-05-02 21:00:00');
    const kept = chapter(2, '2024-05-02 09:00:00');
    const build = (history: History[]) =>
      buildHistoryEntries(history, 'default', true);

    expect(build([kept])).toEqual(
      build([removed, kept]).filter(
        entry => entry.type === 'header' || entry.history.novelId === 2,
      ),
    );
  });
});
