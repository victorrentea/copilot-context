'use strict';
// Read-only queries on VS Code's own SQLite files (state.vscdb, agent-host.db).
// node:sqlite when the runtime has it, else the sqlite3 CLI (present on macOS and most Linux).
const { execFileSync } = require('child_process');
const fs = require('fs');

function viaNode(dbPath, sql, params) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    return undefined;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

function viaCli(dbPath, sql, params) {
  // The CLI takes no bound parameters: inline them as quoted literals.
  const inlined = sql.replace(/\?/g, () => `'${String(params.shift()).replace(/'/g, "''")}'`);
  const out = execFileSync('sqlite3', ['-readonly', '-json', dbPath, inlined], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return out.trim() ? JSON.parse(out) : [];
}

/** Rows of `sql` on `dbPath`, or [] when the file is missing or unreadable. */
function query(dbPath, sql, params = []) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  try {
    const rows = viaNode(dbPath, sql, [...params]);
    if (rows) return rows;
  } catch {
    // fall through to the CLI
  }
  try {
    return viaCli(dbPath, sql, [...params]);
  } catch {
    return [];
  }
}

module.exports = { query };
