import { act, renderHook } from '@testing-library/react-native';

import { useLiveQuery } from '@database/manager/liveQuery';
import { db } from '@database/db';
import { useLibraryNovels } from '../useLibrary';

jest.mock('@hooks/persisted', () => ({
  useLibrarySettings: () => ({ sortOrder: 'name ASC' }),
}));

jest.mock('@database/db', () => ({
  db: { executeSync: jest.fn(), reactiveExecute: jest.fn() },
}));

jest.mock('@database/queries/LibraryQueries', () => ({
  getLibraryNovelsQuery: () => ({
    toSQL: () => ({ sql: 'library', params: [] }),
  }),
}));

jest.mock('@database/queries/CategoryQueries', () => ({}));
jest.mock('@database/queries/NovelQueries', () => ({}));
jest.mock('@services/backgroundTasks', () => ({}));
jest.mock('@hooks/persisted/useBackgroundTasks', () => ({}));

describe('useLibraryNovels', () => {
  it('lists saved novels from the first render and follows Novel changes', () => {
    let publish: ((result: { rows: unknown[] }) => void) | undefined;
    (db.executeSync as jest.Mock).mockReturnValue({
      rows: [{ id: 1 }, { id: 2 }],
    });
    (db.reactiveExecute as jest.Mock).mockImplementation(
      ({ fireOn, callback }) => {
        expect(fireOn).toEqual([{ table: 'Novel' }]);
        publish = callback;
        return jest.fn();
      },
    );
    const renders: number[][] = [];

    renderHook(() => {
      renders.push(useLibraryNovels('source').map(novel => novel.id));
    });

    expect(renders[0]).toEqual([1, 2]);

    act(() => publish?.({ rows: [{ id: 2 }] }));

    expect(renders.at(-1)).toEqual([2]);
  });
});

it('refreshes immediately when query parameters change and ignores the old subscription', () => {
  type Result = { rows: { id: number }[] };
  const subscriptions: ((result: Result) => void)[] = [];
  const unsubscribe = jest.fn();
  jest.mocked(db.executeSync).mockImplementation((_sql, params) => ({
    rows: [{ id: Number(params?.[0]) }],
    rowsAffected: 0,
  }));
  jest.mocked(db.reactiveExecute).mockImplementation(({ callback }) => {
    subscriptions.push(callback as (result: Result) => void);
    return unsubscribe;
  });

  const { result, rerender } = renderHook(
    ({ category }: { category: number }) =>
      useLiveQuery(
        {
          toSQL: () => ({ sql: 'select ?', params: [category] }),
          all: async () => [{ id: category }],
        },
        [{ table: 'Novel' }],
      ),
    { initialProps: { category: 1 } },
  );

  expect(result.current).toEqual([{ id: 1 }]);
  rerender({ category: 2 });
  expect(result.current).toEqual([{ id: 2 }]);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  act(() => subscriptions[0]({ rows: [{ id: 99 }] }));
  expect(result.current).toEqual([{ id: 2 }]);
  act(() => subscriptions[1]({ rows: [{ id: 3 }] }));
  expect(result.current).toEqual([{ id: 3 }]);
});
