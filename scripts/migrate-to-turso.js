const Database = require('better-sqlite3');
const { createClient } = require('@libsql/client');
const path = require('path');

async function migrate() {
  // Local SQLite
  const local = new Database(path.join(__dirname, '..', 'data', 'budget.db'));

  // Turso
  const turso = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });

  console.log('Connected to Turso. Creating schema...');

  // Create tables
  await turso.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('admin', 'viewer'))
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_name TEXT,
      billing_model TEXT DEFAULT 'monthly' CHECK(billing_model IN ('monthly', 'hourly')),
      monthly_rate_per_head REAL,
      worked_hour_divisor REAL DEFAULT 159,
      holiday_multiplier REAL DEFAULT 2.0,
      ot_multiplier REAL DEFAULT 1.5,
      afterhours_multiplier REAL DEFAULT 1.5,
      afterhours_exempt_countries TEXT DEFAULT '["Philippines"]',
      pto_days_per_year INTEGER DEFAULT 10,
      sick_days_per_year INTEGER DEFAULT 3,
      currency TEXT DEFAULT 'USD',
      notes TEXT,
      active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS forecast (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      month TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'All',
      headcount REAL NOT NULL DEFAULT 0,
      rate REAL NOT NULL DEFAULT 0,
      hours REAL,
      total_budget REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(vendor_id, month, role)
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      month TEXT NOT NULL,
      upload_date TEXT DEFAULT (datetime('now')),
      filename TEXT NOT NULL,
      file_data TEXT,
      total_amount REAL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'reviewed', 'approved', 'disputed')),
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT,
      agent_count INTEGER,
      regular_hours REAL,
      ot_hours REAL,
      holiday_hours REAL,
      rate REAL,
      amount REAL,
      line_type TEXT DEFAULT 'service' CHECK(line_type IN ('service', 'overtime', 'holiday', 'adjustment', 'other')),
      role TEXT
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      month TEXT NOT NULL,
      holiday_date TEXT NOT NULL,
      holiday_name TEXT NOT NULL,
      country TEXT,
      holiday_type TEXT DEFAULT 'national' CHECK(holiday_type IN ('national', 'company', 'regional')),
      agents_required INTEGER DEFAULT 0,
      estimated_cost REAL DEFAULT 0,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vendor_rate_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      role_name TEXT NOT NULL,
      hourly_rate REAL NOT NULL,
      headcount INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(vendor_id, role_name)
    );
  `);

  console.log('Schema created. Migrating data...');

  // Migrate each table
  const tables = [
    { name: 'users', columns: ['id', 'name', 'email', 'role'] },
    { name: 'vendors', columns: ['id', 'name', 'short_name', 'billing_model', 'monthly_rate_per_head', 'worked_hour_divisor', 'holiday_multiplier', 'ot_multiplier', 'afterhours_multiplier', 'afterhours_exempt_countries', 'pto_days_per_year', 'sick_days_per_year', 'currency', 'notes', 'active', 'created_at'] },
    { name: 'vendor_rate_tiers', columns: ['id', 'vendor_id', 'role_name', 'hourly_rate', 'headcount', 'sort_order', 'created_at'] },
    { name: 'forecast', columns: ['id', 'vendor_id', 'month', 'role', 'headcount', 'rate', 'hours', 'total_budget', 'notes', 'created_at', 'updated_at'] },
    { name: 'invoices', columns: ['id', 'vendor_id', 'month', 'upload_date', 'filename', 'file_data', 'total_amount', 'status', 'notes', 'created_at'] },
    { name: 'invoice_line_items', columns: ['id', 'invoice_id', 'description', 'agent_count', 'regular_hours', 'ot_hours', 'holiday_hours', 'rate', 'amount', 'line_type'] },
    { name: 'holidays', columns: ['id', 'vendor_id', 'month', 'holiday_date', 'holiday_name', 'country', 'holiday_type', 'agents_required', 'estimated_cost', 'notes', 'created_at'] },
  ];

  for (const table of tables) {
    const rows = local.prepare(`SELECT * FROM ${table.name}`).all();
    console.log(`  ${table.name}: ${rows.length} rows`);

    if (rows.length === 0) continue;

    // Batch in groups of 20 (Turso batch limit considerations)
    const batchSize = 20;
    for (let i = 0; i < rows.length; i += batchSize) {
      const chunk = rows.slice(i, i + batchSize);
      const stmts = chunk.map(row => {
        const cols = table.columns.filter(c => row[c] !== undefined);
        const placeholders = cols.map(() => '?').join(', ');
        const values = cols.map(c => row[c]);
        return {
          sql: `INSERT OR REPLACE INTO ${table.name} (${cols.join(', ')}) VALUES (${placeholders})`,
          args: values,
        };
      });
      await turso.batch(stmts);
    }
  }

  // Check for 'role' column in invoice_line_items (might have been added later)
  try {
    const testRow = local.prepare('SELECT role FROM invoice_line_items LIMIT 1').get();
    if (testRow !== undefined) {
      // Update roles in Turso
      const liRows = local.prepare('SELECT id, role FROM invoice_line_items WHERE role IS NOT NULL').all();
      if (liRows.length > 0) {
        const stmts = liRows.map(r => ({
          sql: 'UPDATE invoice_line_items SET role = ? WHERE id = ?',
          args: [r.role, r.id],
        }));
        for (let i = 0; i < stmts.length; i += 20) {
          await turso.batch(stmts.slice(i, i + 20));
        }
        console.log(`  invoice_line_items roles: ${liRows.length} updated`);
      }
    }
  } catch (e) {
    console.log('  (no role column in local invoice_line_items, skipping)');
  }

  console.log('\nMigration complete! Verifying...');

  // Verify counts
  for (const table of tables) {
    const localCount = local.prepare(`SELECT COUNT(*) as c FROM ${table.name}`).get().c;
    const tursoCount = (await turso.execute(`SELECT COUNT(*) as c FROM ${table.name}`)).rows[0].c;
    const status = Number(localCount) === Number(tursoCount) ? '✓' : '✗';
    console.log(`  ${status} ${table.name}: local=${localCount} turso=${tursoCount}`);
  }

  local.close();
  console.log('\nDone!');
}

migrate().catch(e => {
  console.error('Migration failed:', e);
  process.exit(1);
});
