import { useEffect, useRef, useState } from 'react';
import type { Query } from 'drizzle-orm';

import { db } from '@database/db';
import type { FireOn } from './manager';

interface ExecutableSelect<TResult = any> {
  toSQL(): Query;
  all(): Promise<TResult[]>;
}

interface LiveQueryOptions {
  /** While false the query is not watched, so writes never re-run it. */
  enabled?: boolean;
  /**
   * Read the first result synchronously while rendering. Turn this off for
   * large results that the caller loads itself: it blocks the JS thread.
   */
  initialSync?: boolean;
}

export function useLiveQuery<T extends ExecutableSelect>(
  query: T,
  fireOn: FireOn,
  callback?: (data: Awaited<ReturnType<T['all']>>) => void,
  { enabled = true, initialSync = true }: LiveQueryOptions = {},
) {
  type ReturnValue = Awaited<ReturnType<T['all']>>;

  const { sql: sqlString, params } = query.toSQL();
  const paramsKey = JSON.stringify(params);
  const fireOnKey = JSON.stringify(fireOn);
  const callbackRef = useRef(callback);
  const loadsInitialRows = enabled && initialSync;
  const hasRowsRef = useRef(loadsInitialRows);

  const [data, setData] = useState<ReturnValue>(() =>
    loadsInitialRows
      ? (db.executeSync(sqlString, params as any[]).rows as ReturnValue)
      : ([] as unknown as ReturnValue),
  );

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    // The empty placeholder is not a result: passing it on would clear data
    // the caller loaded itself.
    if (hasRowsRef.current) {
      callbackRef.current?.(data);
    }
  }, [data]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    // Every committed write to a watched table re-runs the query before the
    // write resolves, including writes made by triggers.
    const unsubscribe = db.reactiveExecute({
      query: sqlString,
      arguments: params as any[],
      fireOn,
      callback: (result: { rows: ReturnValue }) => {
        hasRowsRef.current = true;
        setData(result.rows);
      },
    });
    return unsubscribe;
    // oxlint-disable-next-line react/exhaustive-deps
  }, [enabled, sqlString, paramsKey, fireOnKey]);

  return data;
}
