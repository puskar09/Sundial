import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client, type InStatement, type Transaction } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema.js';

export type AppDatabase = LibSQLDatabase<typeof schema>;

export interface DatabaseHandle {
  client: Client;
  db: AppDatabase;
  close: () => void;
}

/**
 * `@libsql/client`'s local Sqlite3Client detaches `this.#db = null` when `.transaction()` is called:
 * - On `:memory:`, subsequent queries would open a brand new empty DB.
 * - On local `file:...`, subsequent queries reopen a fresh connection where per-connection
 *   `PRAGMA foreign_keys = ON` and `PRAGMA busy_timeout = 5000` reset to SQLite defaults!
 * Serializing local SQLite transactions via `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK` on the single
 * connection preserves ACID transactions, rollback, FK enforcement, and busy_timeout cleanly.
 */
function wrapLocalSqliteTransactionClient(rawClient: Client): Client {
  let txQueue: Promise<void> = Promise.resolve();

  const proxy = new Proxy(rawClient, {
    get(target, prop, receiver) {
      if (prop === 'transaction') {
        return async (): Promise<Transaction> => {
          let releaseLock!: () => void;
          const prev = txQueue;
          txQueue = new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
          await prev;

          let closed = false;
          const release = () => {
            if (!closed) {
              closed = true;
              releaseLock();
            }
          };

          try {
            await target.execute('BEGIN IMMEDIATE');
          } catch (err) {
            release();
            throw err;
          }

          const tx: Transaction = {
            closed: false,
            execute: (stmt: InStatement) => target.execute(stmt),
            batch: (stmts: InStatement[]) => target.batch(stmts),
            executeMultiple: (sql: string) => target.executeMultiple(sql),
            commit: async () => {
              try {
                await target.execute('COMMIT');
              } finally {
                tx.closed = true;
                release();
              }
            },
            rollback: async () => {
              try {
                await target.execute('ROLLBACK');
              } finally {
                tx.closed = true;
                release();
              }
            },
            close: () => {
              if (!closed) {
                tx.closed = true;
                void target.execute('ROLLBACK').finally(release);
              }
            },
          };

          return tx;
        };
      }

      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });

  return proxy;
}

export async function createDatabase(
  url: string,
  authToken?: string,
): Promise<DatabaseHandle> {
  const isLocalFile = url.startsWith('file:') && !url.startsWith('file::memory:');
  const isLocalSqlite = url === ':memory:' || url.startsWith('file:');

  if (isLocalFile) {
    const filePath = url.slice('file:'.length);
    const parentDir = path.dirname(filePath);
    if (parentDir && parentDir !== '.') {
      fs.mkdirSync(parentDir, { recursive: true });
    }
  }

  const rawClient = createClient({
    url,
    ...(authToken ? { authToken } : {}),
  });

  const client = isLocalSqlite ? wrapLocalSqliteTransactionClient(rawClient) : rawClient;

  await client.execute('PRAGMA foreign_keys = ON;');
  if (isLocalFile) {
    await client.execute('PRAGMA journal_mode = WAL;');
    await client.execute('PRAGMA busy_timeout = 5000;');
  }

  const db = drizzle(client, { schema });

  return {
    client,
    db,
    close: () => {
      rawClient.close();
    },
  };
}
