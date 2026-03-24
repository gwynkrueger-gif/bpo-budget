const { createClient } = require('@libsql/client');

let _client = null;

function getDb() {
  if (_client) return _client;
  _client = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  return _client;
}

// Helper to run a query and return rows
async function query(sql, args = []) {
  const db = getDb();
  const result = await db.execute({ sql, args });
  return result.rows;
}

// Helper to run a mutation and return lastInsertRowid
async function run(sql, args = []) {
  const db = getDb();
  const result = await db.execute({ sql, args });
  return { lastInsertRowid: result.lastInsertRowid, rowsAffected: result.rowsAffected };
}

// Helper to get a single row
async function get(sql, args = []) {
  const rows = await query(sql, args);
  return rows[0] || null;
}

// Batch execute multiple statements
async function batch(statements) {
  const db = getDb();
  return db.batch(statements);
}

module.exports = { getDb, query, run, get, batch };
