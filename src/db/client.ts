import { createClient, type InStatement } from "@libsql/client";
import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleLibsql } from "drizzle-orm/libsql";

import { ensureSqliteParentDirectory, getDatabaseConfig } from "./config";
import * as schema from "./schema";

type BetterSqliteDatabase = ReturnType<typeof drizzle<typeof schema>>;
type LibsqlDatabase = ReturnType<typeof drizzleLibsql<typeof schema>>;

/**
 * Typed as the production driver: TypeScript cannot resolve overloads such as
 * `select({ ... })` on a union. Always await queries; the local driver's
 * synchronous results are awaitable too.
 */
export type DatabaseClient = LibsqlDatabase;

type DatabaseTransactionClient = Parameters<Parameters<DatabaseClient["transaction"]>[0]>[0];

export type DatabaseHandle = {
  db: DatabaseClient;
  driver: "sqlite" | "turso";
  sqlite: {
    close: () => Promise<void>;
    transaction: <T>(work: (tx: DatabaseTransactionClient) => T) => Promise<T>;
    /** Runs schema changes in one transaction with foreign keys off, which rebuilding a referenced table needs. */
    migrate: (statements: Array<{ sql: string; args: Array<string | number> }>) => Promise<void>;
  };
  targetLabel: string;
};

export function createDatabase(sqlitePath?: string): DatabaseHandle {
  const config = getDatabaseConfig(sqlitePath);

  if (config.kind === "sqlite") {
    ensureSqliteParentDirectory(config.sqlitePath);

    const sqlite = new BetterSqlite3(config.sqlitePath);
    sqlite.pragma("journal_mode = WAL");

    const db = drizzle(sqlite, { schema });
    enableAsyncTransactions(db, sqlite);

    return {
      db: db as unknown as DatabaseClient,
      driver: "sqlite",
      sqlite: {
        async close() {
          sqlite.close();
        },
        async transaction<T>(work: (tx: DatabaseTransactionClient) => T) {
          return runExclusively(config.sqlitePath, async () =>
            db.transaction((tx) => work(tx as unknown as DatabaseTransactionClient)));
        },
        async migrate(statements) {
          await runExclusively(config.sqlitePath, async () => {
            // The pragma is ignored inside a transaction, so it has to be set around it.
            sqlite.pragma("foreign_keys = OFF");
            try {
              const countViolations = () => (sqlite.pragma("foreign_key_check") as unknown[]).length;
              const violationsBefore = countViolations();
              db.transaction(() => {
                for (const { sql, args } of statements) sqlite.prepare(sql).run(...args);
                if (countViolations() > violationsBefore) throw new Error("The migration would break references between tables.");
              });
            } finally {
              sqlite.pragma("foreign_keys = ON");
            }
          });
        },
      },
      targetLabel: config.targetLabel,
    };
  }

  const client = createClient({
    url: config.url,
    authToken: config.authToken,
  });
  const db = drizzleLibsql(client, { schema });

  return {
    db,
    driver: "turso",
    sqlite: {
      async close() {
        client.close();
      },
      async transaction<T>(work: (tx: DatabaseTransactionClient) => T) {
        return db.transaction(async (tx) => work(tx as DatabaseTransactionClient));
      },
      async migrate(statements) {
        await client.migrate(statements satisfies InStatement[]);
      },
    },
    targetLabel: config.targetLabel,
  };
}

/**
 * better-sqlite3 rejects async transaction callbacks and leaves whatever runs
 * after the first `await` outside the transaction. Turso accepts them, so give
 * the local driver the same behavior. Synchronous callbacks stay synchronous.
 */
function enableAsyncTransactions(db: BetterSqliteDatabase, sqlite: BetterSqlite3.Database) {
  const rollback = () => {
    if (sqlite.inTransaction) sqlite.exec("ROLLBACK");
  };

  db.transaction = ((work: (tx: BetterSqliteDatabase) => unknown) => {
    sqlite.exec("BEGIN IMMEDIATE");

    let result: unknown;
    try {
      result = work(db);
      if (!(result instanceof Promise)) {
        sqlite.exec("COMMIT");
        return result;
      }
    } catch (error) {
      rollback();
      throw error;
    }

    return result.then(
      (value) => {
        try {
          sqlite.exec("COMMIT");
        } catch (error) {
          rollback();
          throw error;
        }
        return value;
      },
      (error: unknown) => {
        rollback();
        throw error;
      },
    );
  }) as unknown as BetterSqliteDatabase["transaction"];
}

const transactionQueues = new Map<string, Promise<unknown>>();

/**
 * better-sqlite3 waits for locks synchronously. If two connections in this
 * process overlap async transactions, the waiting one blocks the event loop
 * that the other needs to finish, so run them one at a time per file.
 */
function runExclusively<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = transactionQueues.get(key) ?? Promise.resolve();
  const current = previous.then(work, work);
  transactionQueues.set(key, current.catch(() => undefined));
  return current;
}
