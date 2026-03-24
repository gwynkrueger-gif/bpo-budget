const { createClient } = require('@libsql/client/http');

let _client = null;

function getClient() {
  if (!_client) {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _client;
}

async function initDb() {
  const client = getClient();

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT DEFAULT (datetime('now'))
    );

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
      planned_headcount INTEGER NOT NULL,
      monthly_rate_per_head REAL NOT NULL,
      total_budget REAL NOT NULL,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(vendor_id, month)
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
      line_type TEXT DEFAULT 'service' CHECK(line_type IN ('service', 'overtime', 'holiday', 'adjustment', 'other'))
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      month TEXT NOT NULL,
      holiday_date TEXT NOT NULL,
      holiday_name TEXT NOT NULL,
      holiday_type TEXT DEFAULT 'national' CHECK(holiday_type IN ('national', 'company', 'regional')),
      agents_required INTEGER DEFAULT 0,
      estimated_cost REAL DEFAULT 0,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Seed default data
  const migrationCheck = await client.execute("SELECT 1 FROM _migrations WHERE name = 'initial_seed' LIMIT 1");
  if (migrationCheck.rows.length === 0) {
    try {
      await client.execute({ sql: "INSERT INTO _migrations (name) VALUES (?)", args: ['initial_seed'] });
      await seedData(client);
    } catch (e) {
      if (!e.message?.includes('UNIQUE constraint failed')) throw e;
    }
  }
}

async function seedData(client) {
  // Users
  await client.execute({ sql: "INSERT INTO users (name, email, role) VALUES (?, ?, ?)", args: ['Gwyn', 'gwyn@tryfi.com', 'admin'] });
  await client.execute({ sql: "INSERT INTO users (name, email, role) VALUES (?, ?, ?)", args: ['Barbara', 'barbara@tryfi.com', 'viewer'] });

  // Vendors - PartnerHero/Crescendo with contract rates
  await client.execute({
    sql: `INSERT INTO vendors (name, short_name, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: ['PartnerHero (Crescendo)', 'Crescendo', null, 159, 2.0, 1.5, 1.5, '["Philippines"]', 10, 3, 'USD',
           'Holiday: 2x WHR. OT: 1.5x WHR. After-hours: 1.5x (PH exempt). WHR = Monthly Fee / 159. 10 PTO + 3 sick included in monthly fee.']
  });

  // Vendors - Sirius (rates TBD)
  await client.execute({
    sql: `INSERT INTO vendors (name, short_name, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, currency, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: ['Sirius', 'Sirius', null, 159, 2.0, 1.5, 1.5, '[]', 'USD', 'Rates to be configured from contract/invoices.']
  });
}

let _initialized = false;
async function ensureDb() {
  if (!_initialized) {
    await initDb();
    _initialized = true;
  }
  return getClient();
}

module.exports = { ensureDb };
