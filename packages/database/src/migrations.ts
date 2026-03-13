import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { PoolClient } from "pg";
import { Pool } from "pg";

const advisoryLock = 4_242_424_242;

export async function migrateDatabase(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [advisoryLock]);
    await client.query("CREATE SCHEMA IF NOT EXISTS platform");
    await client.query(`CREATE TABLE IF NOT EXISTS platform.schema_migrations (
      version text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await applyMigrations(client);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [advisoryLock]).catch(() => undefined);
    client.release();
    await pool.end();
  }
}

async function applyMigrations(client: PoolClient): Promise<void> {
  const directory = fileURLToPath(new URL("../migrations", import.meta.url));
  const files = (await readdir(directory)).filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file)).sort();
  for (const file of files) {
    const sql = await readFile(path.join(directory, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = await client.query<{ checksum: string }>("SELECT checksum FROM platform.schema_migrations WHERE version = $1", [file]);
    if (existing.rowCount) {
      if (existing.rows[0]!.checksum !== checksum) throw new Error(`Applied migration ${file} checksum differs from source`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '30s'");
      await client.query(sql);
      await client.query("INSERT INTO platform.schema_migrations(version, checksum) VALUES ($1, $2)", [file, checksum]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
}
