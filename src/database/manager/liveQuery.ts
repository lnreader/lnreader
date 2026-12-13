import { useEffect, useRef, useState } from 'react';
import type { Query } from 'drizzle-orm';

import { db } from '@database/db';
import type { FireOn } from './manager';

interface ExecutableSelect<TResult = any> {
  toSQL(): Query;
  all(): Promise<TResult[]>;
}

export function useLiveQuery<T extends ExecutableSelect>(
  query: T,
  fireOn: FireOn,
  callback?: (data: Awaited<ReturnType<T['all']>>) => void,
) {
  type ReturnValue = Awaited<ReturnType<T['all']>>;

  const { sql: sqlString, params } = query.toSQL();
  const fireOnKey = JSON.stringify(fireOn);
  const callbackRef = useRef(callback);

  const queryKey = JSON.stringify([sqlString, params]);
  const readSnapshot = () => ({
    queryKey,
    rows: db.executeSync(
      sqlString,
      params as Parameters<typeof db.executeSync>[1],
    ).rows as ReturnValue,
  });
  const [snapshot, setSnapshot] = useState(readSnapshot);
  const currentSnapshot =
    snapshot.queryKey === queryKey ? snapshot : readSnapshot();
  if (currentSnapshot !== snapshot) {
    setSnapshot(currentSnapshot);
  }
  const data = currentSnapshot.rows;

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    callbackRef.current?.(data);
  }, [data]);

  useEffect(() => {
    let active = true;
    const unsubscribe = db.reactiveExecute({
      query: sqlString,
      arguments: params,
      fireOn,
      callback: (result: { rows: ReturnValue }) => {
        if (active) {
          setSnapshot(previous =>
            previous.queryKey === queryKey
              ? { queryKey, rows: result.rows }
              : previous,
          );
        }
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
    // oxlint-disable-next-line react/exhaustive-deps
  }, [queryKey, fireOnKey]);

  return data;
}
