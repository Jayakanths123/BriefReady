import pg, { type QueryResultRow } from "pg";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs/promises";
import { config } from "../config.js";

export interface Q {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
}

export interface Db extends Q {
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export class PgliteDb implements Db {
  private constructor(private readonly db: PGlite) {}

  static async create(directory?: string): Promise<PgliteDb> {
    if (directory) await fs.mkdir(directory, { recursive: true });
    const db = directory ? await PGlite.create(directory) : await PGlite.create("memory://");
    return new PgliteDb(db);
  }

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<{ rows: T[]; rowCount: number }> {
    const result = await this.db.query<T>(sql, params);
    return { rows: result.rows, rowCount: result.rows.length };
  }

  async tx<T>(fn: (q: Q) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const q: Q = {
        query: async <R extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) => {
          if (params.length === 0 && sql.includes(";")) {
            await tx.exec(sql);
            return { rows: [] as R[], rowCount: 0 };
          }
          const result = await tx.query<R>(sql, params);
          return { rows: result.rows, rowCount: result.rows.length };
        },
      };
      return fn(q);
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

export class PgDb implements Db {
  private readonly pool: pg.Pool;

  constructor(connectionString: string, searchPath?: string) {
    this.pool = new pg.Pool({
      connectionString,
      options: searchPath ? `-c search_path=${searchPath}` : undefined,
      max: 5,
      ssl: connectionString.includes("supabase")
        ? { rejectUnauthorized: false }
        : undefined,
    });
  }

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<{ rows: T[]; rowCount: number }> {
    const result = await this.pool.query<T>(sql, params);
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
  }

  async tx<T>(fn: (q: Q) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const q: Q = {
        query: async <R extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) => {
          const result = await client.query<R>(sql, params);
          return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
        },
      };
      const value = await fn(q);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function createDb(): Promise<Db> {
  if (config.DB_DRIVER === "supabase") {
    return new PgDb(config.DATABASE_URL);
  }
  if (
    config.PGLITE_DIR
    && config.PGLITE_DIR !== "memory://"
    && process.env.NODE_ENV !== "test"
  ) {
    return PgliteDb.create(config.PGLITE_DIR);
  }
  return PgliteDb.create();
}
