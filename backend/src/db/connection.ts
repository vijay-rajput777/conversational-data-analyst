import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Writable connection: used only by the seed script. */
export function openWritable(dbPath: string): Db {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

/** Read-only connection used for every analyst query. Writes fail at the engine level. */
export function openReadOnly(dbPath: string): Db {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database not found at ${dbPath}. Run "npm run seed" first.`);
  }
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma('query_only = ON');
  return db;
}
