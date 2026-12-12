import type { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import type { D1DatabaseLike, D1PreparedStatementLike, D1Result } from './types';

/**
 * Wraps a portable WebAssembly sql.js Database instance with the exact Cloudflare D1 API surface
 * so all Worker routes, migrations, and automated tests run identically locally and on Cloudflare D1
 * without requiring native C++ bindings.
 */
export function createSqlJsD1Adapter(sqliteDb: SqlJsDatabase): D1DatabaseLike {
  class LocalPreparedStatement implements D1PreparedStatementLike {
    private params: SqlValue[] = [];
    constructor(private readonly sql: string) {}

    bind(...values: unknown[]): D1PreparedStatementLike {
      const next = new LocalPreparedStatement(this.sql);
      next.params = values.map((v) => {
        if (v === undefined || v === null) return null;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (typeof v === 'number' || typeof v === 'string' || v instanceof Uint8Array) return v;
        return String(v);
      });
      return next;
    }

    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqliteDb.prepare(this.sql);
      try {
        stmt.bind(this.params);
        if (!stmt.step()) return null;
        const row = stmt.getAsObject() as Record<string, unknown>;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      } finally {
        stmt.free();
      }
    }

    async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      const stmt = sqliteDb.prepare(this.sql);
      const rows: T[] = [];
      try {
        stmt.bind(this.params);
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return { results: rows, success: true, meta: { changes: 0 } };
      } finally {
        stmt.free();
      }
    }

    async run(): Promise<D1Result> {
      const stmt = sqliteDb.prepare(this.sql);
      try {
        stmt.bind(this.params);
        stmt.step();
        const changes = sqliteDb.getRowsModified();
        return { results: [], success: true, meta: { changes } };
      } finally {
        stmt.free();
      }
    }

    _executeSync(): D1Result {
      const trimmed = this.sql.trim().toUpperCase();
      const stmt = sqliteDb.prepare(this.sql);
      try {
        stmt.bind(this.params);
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.startsWith('WITH')) {
          const rows: Record<string, unknown>[] = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          return { results: rows, success: true, meta: { changes: 0 } };
        }
        stmt.step();
        return { results: [], success: true, meta: { changes: sqliteDb.getRowsModified() } };
      } finally {
        stmt.free();
      }
    }
  }

  return {
    prepare(query: string) {
      return new LocalPreparedStatement(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1Result<T>[]> {
      sqliteDb.run('BEGIN TRANSACTION');
      try {
        const results = statements.map((s) => (s as LocalPreparedStatement)._executeSync() as D1Result<T>);
        sqliteDb.run('COMMIT');
        return results;
      } catch (err) {
        sqliteDb.run('ROLLBACK');
        throw err;
      }
    },
    async exec(query: string) {
      sqliteDb.exec(query);
      return { count: 1, duration: 0 };
    },
  };
}
