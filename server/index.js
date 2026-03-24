const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Database setup
const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

const db = new Database(path.join(dataDir, 'budget.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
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
    line_type TEXT DEFAULT 'service' CHECK(line_type IN ('service', 'overtime', 'holiday', 'adjustment', 'other'))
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

// Seed data if empty
const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
if (userCount.count === 0) {
  db.prepare("INSERT INTO users (name, email, role) VALUES (?, ?, ?)").run('Gwyn', 'gwyn@tryfi.com', 'admin');
  db.prepare("INSERT INTO users (name, email, role) VALUES (?, ?, ?)").run('Barbara', 'barbara@tryfi.com', 'viewer');

  db.prepare(`INSERT INTO vendors (name, short_name, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'PartnerHero (Crescendo)', 'Crescendo', null, 159, 2.0, 1.5, 1.5, '["Philippines"]', 10, 3, 'USD',
    'Monthly per-head model. Rates vary by role/country. WHR = Monthly / 159. Holiday: 2x WHR. OT: 1.5x WHR.'
  );

  const siriusResult = db.prepare(`INSERT INTO vendors (name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, currency, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'Sirius', 'Sirius', 'hourly', null, null, 0, 1.0, 1.0, '[]', 'USD', 'Hourly billing + 3.5% fee. OT at regular rate (1.0x). No holiday premium.'
  );
  const siriusId = siriusResult.lastInsertRowid;

  // Sirius rate tiers
  const insertTier = db.prepare('INSERT INTO vendor_rate_tiers (vendor_id, role_name, hourly_rate, sort_order) VALUES (?, ?, ?, ?)');
  insertTier.run(siriusId, 'Team Lead', 12.95, 1);
  insertTier.run(siriusId, 'German Agent', 12.95, 2);
  insertTier.run(siriusId, 'Dutch Agent', 12.95, 3);
  insertTier.run(siriusId, 'Agent', 10.95, 4);
  insertTier.run(siriusId, 'Workforce Analyst', 10.95, 5);
}

// ========== AUTH ==========
app.post('/api/auth/google', (req, res) => {
  const { credential } = req.body;
  if (!credential) return res.status(400).json({ error: 'Missing credential' });

  try {
    const parts = credential.split('.');
    if (parts.length !== 3) throw new Error('Invalid token');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());

    const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(payload.email);
    if (!user) {
      return res.status(403).json({ error: 'no_account', message: `No account found for ${payload.email}. Ask your admin to add you.`, email: payload.email });
    }

    res.json({ user, googleUser: { email: payload.email, name: payload.name, picture: payload.picture } });
  } catch (e) {
    res.status(401).json({ error: 'auth_failed', message: e.message });
  }
});

// ========== USERS ==========
app.get('/api/users', (req, res) => {
  res.json(db.prepare('SELECT * FROM users ORDER BY name').all());
});

app.post('/api/users', (req, res) => {
  const { name, email, role } = req.body;
  const result = db.prepare('INSERT INTO users (name, email, role) VALUES (?, ?, ?)').run(name, email, role);
  res.json({ id: result.lastInsertRowid, name, email, role });
});

app.delete('/api/users/:id', (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ========== VENDORS ==========
app.get('/api/vendors', (req, res) => {
  const vendors = db.prepare('SELECT * FROM vendors WHERE active = 1 ORDER BY name').all();
  const tiers = db.prepare('SELECT * FROM vendor_rate_tiers ORDER BY sort_order').all();
  const tiersByVendor = {};
  for (const t of tiers) {
    if (!tiersByVendor[t.vendor_id]) tiersByVendor[t.vendor_id] = [];
    tiersByVendor[t.vendor_id].push(t);
  }
  res.json(vendors.map(v => ({ ...v, rate_tiers: tiersByVendor[v.id] || [] })));
});

app.get('/api/vendors/:id', (req, res) => {
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(req.params.id);
  if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
  const rate_tiers = db.prepare('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order').all(req.params.id);
  res.json({ ...vendor, rate_tiers });
});

app.post('/api/vendors', (req, res) => {
  const { name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes } = req.body;
  const result = db.prepare(`INSERT INTO vendors (name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    name, short_name, billing_model || 'monthly', monthly_rate_per_head, worked_hour_divisor || 159, holiday_multiplier || 2.0, ot_multiplier || 1.5, afterhours_multiplier || 1.5, afterhours_exempt_countries || '[]', pto_days_per_year || 10, sick_days_per_year || 3, currency || 'USD', notes
  );
  res.json({ id: result.lastInsertRowid, ...req.body });
});

app.put('/api/vendors/:id', (req, res) => {
  const { name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes } = req.body;
  db.prepare(`UPDATE vendors SET name=?, short_name=?, billing_model=?, monthly_rate_per_head=?, worked_hour_divisor=?, holiday_multiplier=?, ot_multiplier=?, afterhours_multiplier=?, afterhours_exempt_countries=?, pto_days_per_year=?, sick_days_per_year=?, currency=?, notes=? WHERE id=?`).run(
    name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes, req.params.id
  );
  res.json({ ok: true });
});

app.delete('/api/vendors/:id', (req, res) => {
  db.prepare('UPDATE vendors SET active = 0 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ========== RATE TIERS ==========
app.get('/api/vendors/:id/rate-tiers', (req, res) => {
  res.json(db.prepare('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order').all(req.params.id));
});

app.post('/api/vendors/:id/rate-tiers', (req, res) => {
  const { role_name, hourly_rate, headcount, sort_order } = req.body;
  const result = db.prepare('INSERT OR REPLACE INTO vendor_rate_tiers (vendor_id, role_name, hourly_rate, headcount, sort_order) VALUES (?, ?, ?, ?, ?)').run(
    req.params.id, role_name, hourly_rate, headcount || 0, sort_order || 0
  );
  res.json({ id: result.lastInsertRowid, ...req.body });
});

app.put('/api/rate-tiers/:id', (req, res) => {
  const { role_name, hourly_rate, headcount, sort_order } = req.body;
  db.prepare('UPDATE vendor_rate_tiers SET role_name=?, hourly_rate=?, headcount=?, sort_order=? WHERE id=?').run(
    role_name, hourly_rate, headcount, sort_order, req.params.id
  );
  res.json({ ok: true });
});

app.delete('/api/rate-tiers/:id', (req, res) => {
  db.prepare('DELETE FROM vendor_rate_tiers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ========== FORECAST ==========
// Get forecast with role-level detail
app.get('/api/forecast', (req, res) => {
  let sql = 'SELECT f.*, v.name as vendor_name, v.short_name as vendor_short_name, v.billing_model FROM forecast f JOIN vendors v ON f.vendor_id = v.id WHERE 1=1';
  const args = [];
  if (req.query.vendor_id) { sql += ' AND f.vendor_id = ?'; args.push(req.query.vendor_id); }
  if (req.query.year) { sql += " AND f.month LIKE ?"; args.push(`${req.query.year}-%`); }
  sql += ' ORDER BY f.month, v.name, f.role';
  res.json(db.prepare(sql).all(...args));
});

// Get forecast aggregated by vendor+month (for dashboard)
app.get('/api/forecast/summary', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();
  const rows = db.prepare(`
    SELECT f.vendor_id, v.name as vendor_name, v.short_name as vendor_short_name, v.billing_model,
      f.month, SUM(f.headcount) as total_headcount, SUM(f.total_budget) as total_budget,
      SUM(f.hours) as total_hours
    FROM forecast f JOIN vendors v ON f.vendor_id = v.id
    WHERE f.month LIKE ?
    GROUP BY f.vendor_id, f.month
    ORDER BY f.month, v.name
  `).all(`${year}-%`);
  res.json(rows);
});

app.post('/api/forecast', (req, res) => {
  const { vendor_id, month, role, headcount, rate, hours, total_budget, notes } = req.body;
  const result = db.prepare(`INSERT OR REPLACE INTO forecast (vendor_id, month, role, headcount, rate, hours, total_budget, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(vendor_id, month, role || 'All', headcount || 0, rate || 0, hours || null, total_budget || 0, notes);
  res.json({ id: result.lastInsertRowid, ...req.body });
});

app.post('/api/forecast/bulk', (req, res) => {
  const { rows } = req.body;
  const insert = db.prepare(`INSERT OR REPLACE INTO forecast (vendor_id, month, role, headcount, rate, hours, total_budget, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`);
  const tx = db.transaction((rows) => {
    for (const r of rows) {
      insert.run(r.vendor_id, r.month, r.role || 'All', r.headcount || 0, r.rate || 0, r.hours || null, r.total_budget || 0, r.notes || null);
    }
  });
  tx(rows);
  res.json({ ok: true, count: rows.length });
});

app.put('/api/forecast/:id', (req, res) => {
  const { headcount, rate, hours, total_budget, notes } = req.body;
  db.prepare(`UPDATE forecast SET headcount=?, rate=?, hours=?, total_budget=?, notes=?, updated_at=datetime('now') WHERE id=?`).run(
    headcount, rate, hours, total_budget, notes, req.params.id
  );
  res.json({ ok: true });
});

app.delete('/api/forecast/:id', (req, res) => {
  db.prepare('DELETE FROM forecast WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Role-level actuals from invoice line items
app.get('/api/actuals/by-role', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();
  const rows = db.prepare(`
    SELECT i.vendor_id, i.month, il.role, il.line_type,
      SUM(il.amount) as total, SUM(il.agent_count) as headcount,
      SUM(il.regular_hours) as hours, SUM(il.ot_hours) as ot_hours
    FROM invoice_line_items il
    JOIN invoices i ON il.invoice_id = i.id
    WHERE i.month LIKE ? AND i.status != 'disputed'
    GROUP BY i.vendor_id, i.month, il.role
    ORDER BY i.month, i.vendor_id, il.role
  `).all(`${year}-%`);
  res.json(rows);
});

// ========== INVOICES ==========
app.get('/api/invoices', (req, res) => {
  let sql = 'SELECT i.*, v.name as vendor_name, v.short_name as vendor_short_name FROM invoices i JOIN vendors v ON i.vendor_id = v.id WHERE 1=1';
  const args = [];
  if (req.query.vendor_id) { sql += ' AND i.vendor_id = ?'; args.push(req.query.vendor_id); }
  if (req.query.month) { sql += ' AND i.month = ?'; args.push(req.query.month); }
  if (req.query.status) { sql += ' AND i.status = ?'; args.push(req.query.status); }
  sql += ' ORDER BY i.month DESC, i.upload_date DESC';
  // Don't include file_data in list view
  res.json(db.prepare(sql).all(...args).map(({ file_data, ...rest }) => rest));
});

app.get('/api/invoices/:id', (req, res) => {
  const invoice = db.prepare('SELECT i.*, v.name as vendor_name FROM invoices i JOIN vendors v ON i.vendor_id = v.id WHERE i.id = ?').get(req.params.id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  const lineItems = db.prepare('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY id').all(req.params.id);
  // Get forecast for matching
  const forecast = db.prepare('SELECT * FROM forecast WHERE vendor_id = ? AND month = ?').get(invoice.vendor_id, invoice.month);
  res.json({ ...invoice, line_items: lineItems, forecast });
});

app.post('/api/invoices', (req, res) => {
  const { vendor_id, month, filename, file_data, total_amount, notes } = req.body;
  const result = db.prepare('INSERT INTO invoices (vendor_id, month, filename, file_data, total_amount, notes) VALUES (?, ?, ?, ?, ?, ?)').run(
    vendor_id, month, filename, file_data, total_amount, notes
  );
  res.json({ id: result.lastInsertRowid });
});

// Serve invoice PDF
app.get('/api/invoices/:id/pdf', (req, res) => {
  const invoice = db.prepare('SELECT filename, file_data FROM invoices WHERE id = ?').get(req.params.id);
  if (!invoice || !invoice.file_data) return res.status(404).json({ error: 'No PDF data' });
  const base64 = invoice.file_data.replace(/^data:application\/pdf;base64,/, '');
  const buffer = Buffer.from(base64, 'base64');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${invoice.filename}"`);
  res.send(buffer);
});

app.post('/api/invoices/:id/parse', (req, res) => {
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(req.params.id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (!invoice.file_data) return res.status(400).json({ error: 'No file data' });

  try {
    const pdfParse = require('pdf-parse');
    const buffer = Buffer.from(invoice.file_data.replace(/^data:application\/pdf;base64,/, ''), 'base64');
    pdfParse(buffer).then(data => {
      const text = data.text;
      const lines = extractLineItems(text);
      const total = extractTotal(text);
      res.json({ rawText: text, parsedLines: lines, parsedTotal: total });
    }).catch(e => {
      res.status(500).json({ error: 'PDF parse failed', message: e.message, rawText: null });
    });
  } catch (e) {
    res.status(500).json({ error: 'PDF parse not available', message: e.message });
  }
});

app.post('/api/invoices/:id/line-items', (req, res) => {
  const { line_items } = req.body;
  // Clear existing line items
  db.prepare('DELETE FROM invoice_line_items WHERE invoice_id = ?').run(req.params.id);
  const insert = db.prepare('INSERT INTO invoice_line_items (invoice_id, description, agent_count, regular_hours, ot_hours, holiday_hours, rate, amount, line_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const tx = db.transaction((items) => {
    for (const li of items) {
      insert.run(req.params.id, li.description, li.agent_count, li.regular_hours, li.ot_hours, li.holiday_hours, li.rate, li.amount, li.line_type || 'service');
    }
  });
  tx(line_items);

  // Update invoice total from line items
  const sum = db.prepare('SELECT SUM(amount) as total FROM invoice_line_items WHERE invoice_id = ?').get(req.params.id);
  if (sum.total != null) {
    db.prepare('UPDATE invoices SET total_amount = ? WHERE id = ?').run(sum.total, req.params.id);
  }

  res.json({ ok: true, count: line_items.length });
});

app.put('/api/invoices/:id', (req, res) => {
  const { status, total_amount, notes } = req.body;
  const sets = [];
  const args = [];
  if (status !== undefined) { sets.push('status = ?'); args.push(status); }
  if (total_amount !== undefined) { sets.push('total_amount = ?'); args.push(total_amount); }
  if (notes !== undefined) { sets.push('notes = ?'); args.push(notes); }
  if (sets.length === 0) return res.json({ ok: true });
  args.push(req.params.id);
  db.prepare(`UPDATE invoices SET ${sets.join(', ')} WHERE id = ?`).run(...args);
  res.json({ ok: true });
});

app.delete('/api/invoices/:id', (req, res) => {
  db.prepare('DELETE FROM invoice_line_items WHERE invoice_id = ?').run(req.params.id);
  db.prepare('DELETE FROM invoices WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ========== HOLIDAYS ==========
app.get('/api/holidays', (req, res) => {
  let sql = 'SELECT h.*, v.name as vendor_name, v.short_name as vendor_short_name FROM holidays h JOIN vendors v ON h.vendor_id = v.id WHERE 1=1';
  const args = [];
  if (req.query.vendor_id) { sql += ' AND h.vendor_id = ?'; args.push(req.query.vendor_id); }
  if (req.query.month) { sql += ' AND h.month = ?'; args.push(req.query.month); }
  if (req.query.year) { sql += ' AND h.holiday_date LIKE ?'; args.push(req.query.year + '%'); }
  sql += ' ORDER BY h.holiday_date';
  res.json(db.prepare(sql).all(...args));
});

app.post('/api/holidays', (req, res) => {
  const { vendor_id, month, holiday_date, holiday_name, country, holiday_type, agents_required, estimated_cost, notes } = req.body;
  const result = db.prepare('INSERT INTO holidays (vendor_id, month, holiday_date, holiday_name, country, holiday_type, agents_required, estimated_cost, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    vendor_id, month, holiday_date, holiday_name, country || null, holiday_type || 'national', agents_required || 0, estimated_cost || 0, notes
  );
  res.json({ id: result.lastInsertRowid });
});

app.put('/api/holidays/:id', (req, res) => {
  const { holiday_date, holiday_name, country, holiday_type, agents_required, estimated_cost, notes } = req.body;
  db.prepare('UPDATE holidays SET holiday_date=?, holiday_name=?, country=?, holiday_type=?, agents_required=?, estimated_cost=?, notes=? WHERE id=?').run(
    holiday_date, holiday_name, country, holiday_type, agents_required, estimated_cost, notes, req.params.id
  );
  res.json({ ok: true });
});

app.delete('/api/holidays/:id', (req, res) => {
  db.prepare('DELETE FROM holidays WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/holidays/calculate', (req, res) => {
  const { vendor_id, month } = req.body;
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendor_id);
  if (!vendor) return res.status(404).json({ error: 'Vendor not found' });

  const holidays = db.prepare('SELECT * FROM holidays WHERE vendor_id = ? AND month = ? ORDER BY holiday_date').all(vendor_id, month);
  const whr = vendor.monthly_rate_per_head ? vendor.monthly_rate_per_head / vendor.worked_hour_divisor : 0;

  let total = 0;
  const breakdown = holidays.map(h => {
    const costPerAgent = whr * vendor.holiday_multiplier * 8;
    const cost = costPerAgent * (h.agents_required || 0);
    total += cost;
    return { ...h, cost_per_agent: costPerAgent, calculated_cost: cost };
  });

  res.json({ worked_hour_rate: whr, breakdown, total, vendor_name: vendor.name });
});

// ========== COVERAGE PLANNER ==========
// Get all Crescendo holidays with coverage data for a given year
app.get('/api/coverage', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();

  // Get Crescendo vendor (id 1) holidays
  const crescendo = db.prepare("SELECT * FROM vendors WHERE short_name = 'Crescendo' AND active = 1").get();
  const sirius = db.prepare("SELECT * FROM vendors WHERE short_name = 'Sirius' AND active = 1").get();
  if (!crescendo || !sirius) return res.json({ error: 'Vendors not found', holidays: [] });

  const siriusTiers = db.prepare('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order').all(sirius.id);

  const holidays = db.prepare(`
    SELECT h.*, COALESCE(f.total_hc, 0) as crescendo_headcount
    FROM holidays h
    LEFT JOIN (SELECT vendor_id, month, SUM(headcount) as total_hc FROM forecast GROUP BY vendor_id, month) f
      ON h.vendor_id = f.vendor_id AND h.month = f.month
    WHERE h.vendor_id = ? AND h.month LIKE ?
    ORDER BY h.holiday_date
  `).all(crescendo.id, `${year}-%`);

  res.json({
    crescendo: { id: crescendo.id, name: crescendo.name, short_name: crescendo.short_name },
    sirius: { id: sirius.id, name: sirius.name, short_name: sirius.short_name, ot_multiplier: sirius.ot_multiplier, rate_tiers: siriusTiers },
    holidays,
  });
});

// Save coverage plan for a holiday
app.post('/api/coverage/:holidayId', (req, res) => {
  const { agents_off, coverage_hours, sirius_tier_id, sirius_agents, notes } = req.body;
  // Store coverage data on the holiday record
  db.prepare(`UPDATE holidays SET agents_required = ?, estimated_cost = ?, notes = ? WHERE id = ?`).run(
    agents_off || 0, coverage_hours || 0, notes || null, req.params.holidayId
  );
  res.json({ ok: true });
});

// ========== BUDGET SUMMARY ==========
// Monthly breakdown by vendor with role detail
app.get('/api/budget/summary', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();
  const rows = db.prepare(`
    SELECT
      v.id as vendor_id, v.name as vendor_name, v.short_name, v.billing_model,
      fm.month,
      COALESCE(fm.total_headcount, 0) as planned_headcount,
      COALESCE(fm.total_budget, 0) as total_budget,
      COALESCE(i.actual_total, 0) as actual_total,
      COALESCE(fm.total_budget, 0) - COALESCE(i.actual_total, 0) as variance
    FROM vendors v
    LEFT JOIN (
      SELECT vendor_id, month, SUM(headcount) as total_headcount, SUM(total_budget) as total_budget
      FROM forecast WHERE month LIKE ? GROUP BY vendor_id, month
    ) fm ON v.id = fm.vendor_id
    LEFT JOIN (
      SELECT vendor_id, month, SUM(total_amount) as actual_total
      FROM invoices WHERE status != 'disputed'
      GROUP BY vendor_id, month
    ) i ON v.id = i.vendor_id AND fm.month = i.month
    WHERE v.active = 1 AND fm.month IS NOT NULL
    ORDER BY fm.month, v.name
  `).all(`${year}-%`);
  res.json(rows);
});

app.get('/api/budget/dashboard', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();

  const totalBudget = db.prepare("SELECT COALESCE(SUM(total_budget), 0) as total FROM forecast WHERE month LIKE ?").get(`${year}-%`);
  const totalSpent = db.prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM invoices WHERE month LIKE ? AND status != 'disputed'").get(`${year}-%`);
  const vendorCount = db.prepare("SELECT COUNT(*) as count FROM vendors WHERE active = 1").get();
  // Holiday + OT costs from actual invoice line items
  const totalHolidayCost = db.prepare(`
    SELECT COALESCE(SUM(il.amount), 0) as total
    FROM invoice_line_items il
    JOIN invoices i ON il.invoice_id = i.id
    WHERE i.month LIKE ? AND i.status != 'disputed'
    AND il.line_type IN ('holiday', 'overtime')
  `).get(`${year}-%`);

  // Vendor-level YTD breakdown
  const vendorBreakdown = db.prepare(`
    SELECT v.id, v.name, v.short_name, v.billing_model,
      COALESCE(f.budget, 0) as total_budget,
      COALESCE(i.spent, 0) as total_spent,
      COALESCE(f.budget, 0) - COALESCE(i.spent, 0) as variance,
      COALESCE(f.hc, 0) as total_headcount
    FROM vendors v
    LEFT JOIN (SELECT vendor_id, SUM(total_budget) as budget, SUM(headcount) as hc FROM forecast WHERE month LIKE ? GROUP BY vendor_id) f ON v.id = f.vendor_id
    LEFT JOIN (SELECT vendor_id, SUM(total_amount) as spent FROM invoices WHERE month LIKE ? AND status != 'disputed' GROUP BY vendor_id) i ON v.id = i.vendor_id
    WHERE v.active = 1
    ORDER BY v.name
  `).all(`${year}-%`, `${year}-%`);

  // Monthly chart data (by month, per vendor)
  const monthlyData = db.prepare(`
    SELECT fm.month, v.short_name as vendor,
      COALESCE(fm.budget, 0) as budget,
      COALESCE(i.spent, 0) as actual
    FROM (
      SELECT vendor_id, month, SUM(total_budget) as budget FROM forecast WHERE month LIKE ? GROUP BY vendor_id, month
    ) fm
    JOIN vendors v ON fm.vendor_id = v.id
    LEFT JOIN (
      SELECT vendor_id, month, SUM(total_amount) as spent FROM invoices WHERE status != 'disputed' GROUP BY vendor_id, month
    ) i ON fm.vendor_id = i.vendor_id AND fm.month = i.month
    ORDER BY fm.month, v.name
  `).all(`${year}-%`);

  res.json({
    total_budget: totalBudget.total,
    total_spent: totalSpent.total,
    variance: totalBudget.total - totalSpent.total,
    vendor_count: vendorCount.count,
    holiday_cost: totalHolidayCost.total,
    vendor_breakdown: vendorBreakdown,
    monthly_data: monthlyData,
  });
});

app.get('/api/budget/export', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();
  const rows = db.prepare(`
    SELECT v.name as vendor, f.month, f.role, f.headcount, f.rate, f.hours, f.total_budget,
      COALESCE(i.actual_total, 0) as actual_total
    FROM forecast f
    JOIN vendors v ON f.vendor_id = v.id
    LEFT JOIN (SELECT vendor_id, month, SUM(total_amount) as actual_total FROM invoices WHERE status != 'disputed' GROUP BY vendor_id, month) i
      ON f.vendor_id = i.vendor_id AND f.month = i.month
    WHERE f.month LIKE ?
    ORDER BY f.month, v.name, f.role
  `).all(`${year}-%`);

  const csv = ['Vendor,Month,Role,Headcount,Rate,Hours,Budget,Actual'];
  for (const r of rows) {
    csv.push(`"${r.vendor}",${r.month},"${r.role}",${r.headcount},${r.rate},${r.hours || ''},${r.total_budget},${r.actual_total}`);
  }
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=bpo-budget-${year}.csv`);
  res.send(csv.join('\n'));
});

// ========== HEALTH ==========
app.get('/api/health', (req, res) => {
  const count = db.prepare('SELECT COUNT(*) as count FROM vendors').get();
  res.json({ status: 'ok', vendors: count.count });
});

// ========== HELPERS ==========
function extractLineItems(text) {
  const lines = [];
  // Look for dollar amounts with context
  const dollarPattern = /\$[\d,]+\.?\d*/g;
  const matches = text.match(dollarPattern) || [];

  // Try to find lines with amounts
  const textLines = text.split('\n').filter(l => l.trim());
  for (const line of textLines) {
    const amounts = line.match(dollarPattern);
    if (amounts && amounts.length > 0) {
      const amount = parseFloat(amounts[amounts.length - 1].replace(/[$,]/g, ''));
      if (amount > 0) {
        lines.push({
          description: line.trim().substring(0, 200),
          agent_count: null,
          regular_hours: null,
          ot_hours: null,
          holiday_hours: null,
          rate: null,
          amount,
          line_type: 'service',
        });
      }
    }
  }
  return lines;
}

function extractTotal(text) {
  // Look for "total" near a dollar amount
  const totalPattern = /total[:\s]*\$?([\d,]+\.?\d*)/i;
  const match = text.match(totalPattern);
  if (match) return parseFloat(match[1].replace(/,/g, ''));

  // Look for "amount due" pattern
  const duePattern = /(?:amount\s+due|balance\s+due|total\s+due)[:\s]*\$?([\d,]+\.?\d*)/i;
  const dueMatch = text.match(duePattern);
  if (dueMatch) return parseFloat(dueMatch[1].replace(/,/g, ''));

  return null;
}

const PORT = 3002;
app.listen(PORT, () => {
  console.log(`BPO Budget API running on http://localhost:${PORT}`);
});
