import { createClient } from "@libsql/client";
import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleLibsql } from "drizzle-orm/libsql";

import { ensureSqliteParentDirectory, getDatabaseConfig } from "./config";
import * as schema from "./schema";

type BetterSqliteDatabase = ReturnType<typeof drizzle<typeof schema>>;
type LibsqlDatabase = ReturnType<typeof drizzleLibsql<typeof schema>>;

export type DatabaseClient = BetterSqliteDatabase | LibsqlDatabase;

type DatabaseTransactionClient = Parameters<Parameters<DatabaseClient["transaction"]>[0]>[0];

export type DatabaseHandle = {
  db: DatabaseClient;
  driver: "sqlite" | "turso";
  sqlite: {
    close: () => Promise<void>;
    transaction: <T>(work: (tx: DatabaseTransactionClient) => T) => Promise<T>;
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
      db,
      driver: "sqlite",
      sqlite: {
        async close() {
          sqlite.close();
        },
        async transaction<T>(work: (tx: DatabaseTransactionClient) => T) {
          return db.transaction((tx) => work(tx as unknown as DatabaseTransactionClient));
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
