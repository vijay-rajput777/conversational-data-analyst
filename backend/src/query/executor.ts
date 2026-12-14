import { ALLOWED_VIEWS } from '../catalog/catalog.js';
import type { Db } from '../db/connection.js';
import { AppError } from '../errors.js';
import type { Row } from '../types.js';
import type { CompiledQuery } from './compiler.js';

/**
 * Defence in depth: even though SQL is compiled from a validated spec, assert the final
 * statement is a single SELECT over an allow-listed view before it reaches the database.
 */
export function assertSafeSql(sql: string): void {
  const stripped = sql.replace(/"(?:[^"]|"")*"/g, '""').replace(/'(?:[^']|'')*'/g, "''");
  if (!/^\s*SELECT\b/i.test(stripped)) throw new Error('Only SELECT statements are allowed');
  if (stripped.includes(';')) throw new Error('Multiple statements are not allowed');
  if (/--|\/\*/.test(stripped)) throw new Error('SQL comments are not allowed');
  if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|REPLACE|VACUUM|UNION)\b/i.test(stripped)) {
    throw new Error('Statement contains a forbidden keyword');
  }
  const tables = [...sql.matchAll(/\b(?:FROM|JOIN)\s+"([^"]+)"/gi)].map((m) => m[1] as string);
  if (tables.length === 0 || tables.some((t) => !ALLOWED_VIEWS.has(t))) {
    throw new Error('Statement references a table that is not allow-listed');
  }
}

export function executeQuery(db: Db, query: CompiledQuery, maxRows: number): { rows: Row[]; truncated: boolean } {
  try {
    assertSafeSql(query.text);
    const rows = db.prepare(query.text).all(...query.params) as Row[];
    const truncated = rows.length > maxRows;
    return { rows: truncated ? rows.slice(0, maxRows) : rows, truncated };
  } catch (err) {
    // Log details server-side; never leak SQL engine messages to the client.
    console.error('[query] execution failed:', err instanceof Error ? err.message : err);
    throw new AppError('QUERY_FAILED', 500, 'The query could not be executed. Please try rephrasing your question.');
  }
}
