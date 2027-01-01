import type { drizzleDb } from '@database/db';
import type {
  SQLBatchTuple,
  Scalar,
  Transaction,
} from '@op-engineering/op-sqlite';
import type { IDbManager, QueryExecutor } from './manager.d';
import { DbTaskQueue } from './queue';
import { Schema } from '../schema';
import { GetSelectTableName } from 'drizzle-orm/query-builders/select.types';
import {
  AnyColumn,
  fillPlaceholders,
  Placeholder,
  Query,
  sql,
} from 'drizzle-orm';
import { SQLitePreparedQuery } from 'drizzle-orm/sqlite-core';

type DrizzleDb = typeof drizzleDb;

interface ExecutableSelect<TResult = any> {
  toSQL(): Query;
  all(): Promise<TResult[]>;
  get(): Promise<TResult | undefined>;
}

let _dbManager: DbManager | undefined;

export const __resetDbManagerForTests = () => {
  _dbManager = undefined;
};

export function castInt(value: number | string | AnyColumn) {
  return sql`CAST(${value} AS INTEGER)`;
}

class DbManager implements IDbManager {
  private readonly db: DrizzleDb;
  private readonly queue: DbTaskQueue;

  public readonly select: DrizzleDb['select'];
  public readonly selectDistinct: DrizzleDb['selectDistinct'];
  public readonly $count: DrizzleDb['$count'];
  public readonly query: DrizzleDb['query'];
  public readonly run: DrizzleDb['run'];
  public readonly transaction: DrizzleDb['transaction'];
  public readonly with: DrizzleDb['with'];
  public readonly $with: DrizzleDb['$with'];
  public readonly all: DrizzleDb['all'];
  public readonly get: DrizzleDb['get'];
  public readonly values: DrizzleDb['values'];

  private constructor(dbInstance: DrizzleDb) {
    this.db = dbInstance;
    this.queue = new DbTaskQueue();
    this.select = this.db.select.bind(this.db);
    this.selectDistinct = this.db.selectDistinct.bind(this.db);
    this.$count = this.db.$count.bind(this.db);
    this.query = this.db.query;
    this.run = this.db.run.bind(this.db);
    this.transaction = this.db.transaction.bind(this.db);
    this.with = this.db.with.bind(this.db);
    this.$with = this.db.$with.bind(this.db);
    this.all = this.db.all.bind(this.db);
    this.get = this.db.get.bind(this.db);
    this.values = this.db.values.bind(this.db);
  }

  public static create(dbInstance: DrizzleDb): DbManager {
    if (_dbManager) return _dbManager;
    _dbManager = new DbManager(dbInstance);
    return _dbManager;
  }

  public getSync<T extends ExecutableSelect>(
    query: T,
  ): Awaited<ReturnType<T['get']>> {
    const { sql: sqlString, params } = query.toSQL();
    return this.db.$client.executeSync(sqlString, params as any[])
      .rows[0] as Awaited<ReturnType<T['get']>>;
  }

  public allSync<T extends ExecutableSelect>(
    query: T,
  ): Awaited<ReturnType<T['all']>> {
    const { sql: sqlString, params } = query.toSQL();
    return this.db.$client.executeSync(sqlString, params as any[])
      .rows as Awaited<ReturnType<T['all']>>;
  }

  public async batch<T extends Record<string, unknown>>(
    data: T[],
    fn: (
      tx: QueryExecutor,
      ph: (arg: Extract<keyof T, string>) => Placeholder,
    ) => SQLitePreparedQuery<any>,
    then?: (tx: Parameters<typeof fn>[0]) => {
      toSQL(): { sql: string; params: unknown[] };
    },
  ) {
    if (!data.length) {
      return;
    }

    const ph = (arg: Extract<keyof T, string>) => sql.placeholder(arg);
    const prepared = fn(this.db, ph);
    const query = prepared.getQuery();
    const params = data.map(item => {
      const values = fillPlaceholders(query.params, item);
      return values.map(value =>
        value === undefined ? null : (value as Scalar),
      ) as Scalar[];
    });
    const commands: SQLBatchTuple[] = [[query.sql, params]];
    if (then) {
      const last = then(this.db as unknown as Parameters<typeof fn>[0]).toSQL();
      commands.push([last.sql, last.params as Scalar[]]);
    }

    await this.queue.enqueue({
      id: 'write',
      run: async () => {
        await this.db.$client.executeBatch(commands);
        this.db.$client?.flushPendingReactiveQueries();
      },
    });
  }

  public async write<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    return await this.queue.enqueue({
      id: 'write',
      run: async () => {
        const client = this.db.$client;
        // Not Drizzle's transaction: on op-sqlite it returns before its COMMIT
        // has run. Not op-sqlite's: it runs COMMIT on the JS thread, where a
        // WAL checkpoint would stall the reader.
        await client.execute('BEGIN TRANSACTION');
        try {
          const result = await fn(this.db);
          await client.execute('COMMIT');
          await client.flushPendingReactiveQueries();
          return result;
        } catch (error) {
          // SQLite may already have rolled back (disk full, I/O error); the
          // ROLLBACK then fails and must not replace the cause.
          await client.execute('ROLLBACK').catch(() => {});
          throw error;
        }
      },
    });
  }

  public async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return await this.queue.enqueue({ id: 'write', run: fn });
  }

  public async writeRaw<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return await this.queue.enqueue({
      id: 'write',
      run: async () => {
        let result!: T;
        let cause: { error: unknown } | undefined;
        // Drizzle's op-sqlite transaction issues COMMIT without awaiting an
        // async body; op-sqlite's own transaction awaits it before COMMIT.
        try {
          await this.db.$client.transaction(async (tx: Transaction) => {
            try {
              result = await fn(tx);
              // op-sqlite's implicit commit is not awaited, so a failed COMMIT
              // (disk full, I/O error) would be lost; committing here surfaces it.
              await tx.commit();
            } catch (error) {
              cause = { error };
              throw error;
            }
          });
        } catch (error) {
          // op-sqlite throws its ROLLBACK's failure in place of the cause when
          // SQLite has already rolled back.
          throw cause ? cause.error : error;
        }
        return result;
      },
    });
  }
}

export const createDbManager = (dbInstance: DrizzleDb) => {
  return DbManager.create(dbInstance);
};

type TableNames = GetSelectTableName<Schema[keyof Schema]>;
export type FireOn = { table: TableNames; ids?: number[] }[];
