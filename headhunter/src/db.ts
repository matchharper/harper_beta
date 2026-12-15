// The database under the store. In production it is Harper's Postgres (the same tables the
// web app writes: intake, inbound mail, Slack, the team screen). Simulations and checks run
// on PGlite, an embedded Postgres kept in a directory, with the same migration applied.
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { ROOT } from "./config.js";

export type Row = Record<string, any>;

export interface Db {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]>;
  // Runs `fn` in one transaction. Inside it, use the handle it is given, not this one.
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const MIGRATION = path.resolve(ROOT, "..", "supabase", "migrations", "20261214120500_headhunter.sql");

// Text arrays and json come back parsed from both drivers; numbers stored as numeric come
// back as strings from pg, and are read with Number() where they are used.
class PgDb implements Db {
  constructor(private pool: pg.Pool | pg.PoolClient, private inTx = false) {}
  async query<T extends Row>(text: string, params: unknown[] = []) {
    return (await this.pool.query(text, params)).rows as T[];
  }
  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    const client = await (this.pool as pg.Pool).connect();
    try {
      await client.query("BEGIN");
      const result = await fn(new PgDb(client, true));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async close() {
    if (!this.inTx) await (this.pool as pg.Pool).end();
  }
}

type LiteHandle = Pick<PGlite, "query">;

class LiteDb implements Db {
  constructor(private lite: PGlite, private handle: LiteHandle = lite, private inTx = false) {}
  async query<T extends Row>(text: string, params: unknown[] = []) {
    return (await this.handle.query<T>(text, params)).rows;
  }
  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    return this.lite.transaction((tx) => fn(new LiteDb(this.lite, tx, true)));
  }
  async close() {
    if (!this.inTx) await this.lite.close();
  }
}

export async function connectPostgres(url: string): Promise<Db> {
  const supabase = /supabase\.(co|com)/i.test(url);
  const pool = new pg.Pool({ connectionString: url, max: 6, ssl: supabase ? { rejectUnauthorized: false } : undefined });
  return new PgDb(pool);
}

// An embedded database in `dir`, created with the headhunter migration the first time.
export async function openLocal(dir: string): Promise<Db> {
  const fresh = !fs.existsSync(path.join(dir, "PG_VERSION"));
  fs.mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  if (fresh) await applyMigration(lite);
  return new LiteDb(lite);
}

// The migration grants to Supabase's roles; an empty database needs them to exist.
async function applyMigration(lite: PGlite) {
  for (const role of ["anon", "authenticated", "service_role"]) {
    await lite.exec(`do $$ begin create role ${role}; exception when duplicate_object then null; end $$;`);
  }
  await lite.exec(fs.readFileSync(MIGRATION, "utf8"));
}

export async function applyMigrationTo(db: Db) {
  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.query(`do $$ begin create role ${role}; exception when duplicate_object then null; end $$;`);
  }
  await db.query(fs.readFileSync(MIGRATION, "utf8"));
}
