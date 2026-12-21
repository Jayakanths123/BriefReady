import pg from "pg";
import { randomUUID } from "node:crypto";
import { Db, PgDb, PgliteDb } from "../src/db/connection.js";

class IsolatedPostgresDb extends PgDb {
  constructor(
    connectionString: string,
    private readonly schema: string,
  ) {
    super(connectionString, schema);
  }

  override async close(): Promise<void> {
    await super.close();
    const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query(`drop schema if exists "${this.schema}" cascade`);
    } finally {
      await client.end();
    }
  }
}

export async function createTestDb(): Promise<Db> {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    if (process.env.BRIEFREADY_REQUIRE_POSTGRES === "1") {
      throw new Error("TEST_DATABASE_URL is required for PostgreSQL tests");
    }
    return PgliteDb.create();
  }

  const schema = `briefready_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(`create schema "${schema}"`);
  } finally {
    await client.end();
  }
  return new IsolatedPostgresDb(connectionString, schema);
}
