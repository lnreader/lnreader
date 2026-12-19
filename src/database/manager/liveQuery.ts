import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Query } from 'drizzle-orm';

import { db } from '@database/db';
import type { FireOn } from './manager';

interface ExecutableSelect<TResult = any> {
  toSQL(): Query;
  all(): Promise<TResult[]>;
}

export function useRefreshableLiveQuery<T extends ExecutableSelect>(
  query: T,
  fireOn: FireOn,
  rowsEqual?: (
    previous: Awaited<ReturnType<T['all']>>,
    next: Awaited<ReturnType<T['all']>>,
  ) => boolean,
) {
  type Rows = Awaited<ReturnType<T['all']>>;
  const { sql: sqlString, params } = useMemo(() => query.toSQL(), [query]);
  const queryKey = JSON.stringify([sqlString, params]);
  const fireOnKey = JSON.stringify(fireOn);
  const readRows = () =>
    db.executeSync(sqlString, params as Parameters<typeof db.executeSync>[1])
      .rows as Rows;

  const [snapshot, setSnapshot] = useState(() => ({
    queryKey,
    rows: readRows(),
  }));
  const current =
    snapshot.queryKey === queryKey ? snapshot : { queryKey, rows: readRows() };
  if (current !== snapshot) {
    setSnapshot(current);
  }

  const publish = useCallback(
    (rows: Rows) => {
      setSnapshot(previous =>
        previous.queryKey !== queryKey || rowsEqual?.(previous.rows, rows)
          ? previous
          : { queryKey, rows },
      );
    },
    [queryKey, rowsEqual],
  );

  // SQL, parameters, and subscriptions are compared by value.
  useEffect(() => {
    let active = true;
    const unsubscribe = db.reactiveExecute({
      query: sqlString,
      arguments: params,
      fireOn,
      callback: (result: { rows: Rows }) => {
        if (active) publish(result.rows);
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
    // oxlint-disable-next-line react/exhaustive-deps
  }, [fireOnKey, publish]);

  // Reconcile writes from a different database connection through the same
  // snapshot used by the native subscription.
  // oxlint-disable-next-line react/exhaustive-deps
  const refresh = useCallback(() => publish(readRows()), [publish]);

  return { data: current.rows, refresh };
}

export function useLiveQuery<T extends ExecutableSelect>(
  query: T,
  fireOn: FireOn,
) {
  return useRefreshableLiveQuery(query, fireOn).data;
}
