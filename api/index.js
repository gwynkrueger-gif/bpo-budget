const { query, run, get, batch, getDb } = require('./_db');

module.exports = async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // Parse URL - req.url may be just the path portion
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  } catch {
    parsedUrl = new URL(`https://localhost${req.url}`);
  }
  const path = parsedUrl.pathname.replace(/^\/api/, '');
  const url = parsedUrl;
  const method = req.method;

  try {
    // ========== HEALTH ==========
    if (path === '/health' && method === 'GET') {
      const row = await get('SELECT COUNT(*) as count FROM vendors');
      return res.json({ status: 'ok', vendors: Number(row.count) });
    }

    // ========== VENDORS ==========
    if (path === '/vendors' && method === 'GET') {
      const vendors = await query('SELECT * FROM vendors WHERE active = 1 ORDER BY name');
      const tiers = await query('SELECT * FROM vendor_rate_tiers ORDER BY sort_order');
      const tiersByVendor = {};
      for (const t of tiers) {
        const vid = Number(t.vendor_id);
        if (!tiersByVendor[vid]) tiersByVendor[vid] = [];
        tiersByVendor[vid].push(t);
      }
      return res.json(vendors.map(v => ({ ...v, rate_tiers: tiersByVendor[Number(v.id)] || [] })));
    }

    const vendorMatch = path.match(/^\/vendors\/(\d+)$/);
    if (vendorMatch && method === 'GET') {
      const vendor = await get('SELECT * FROM vendors WHERE id = ?', [vendorMatch[1]]);
      if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
      const rate_tiers = await query('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order', [vendorMatch[1]]);
      return res.json({ ...vendor, rate_tiers });
    }

    if (path === '/vendors' && method === 'POST') {
      const b = req.body;
      const result = await run(`INSERT INTO vendors (name, short_name, billing_model, monthly_rate_per_head, worked_hour_divisor, holiday_multiplier, ot_multiplier, afterhours_multiplier, afterhours_exempt_countries, pto_days_per_year, sick_days_per_year, currency, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [b.name, b.short_name, b.billing_model || 'monthly', b.monthly_rate_per_head, b.worked_hour_divisor || 159, b.holiday_multiplier || 2.0, b.ot_multiplier || 1.5, b.afterhours_multiplier || 1.5, b.afterhours_exempt_countries || '[]', b.pto_days_per_year || 10, b.sick_days_per_year || 3, b.currency || 'USD', b.notes]);
      return res.json({ id: Number(result.lastInsertRowid), ...b });
    }

    if (vendorMatch && method === 'PUT') {
      const b = req.body;
      await run(`UPDATE vendors SET name=?, short_name=?, billing_model=?, monthly_rate_per_head=?, worked_hour_divisor=?, holiday_multiplier=?, ot_multiplier=?, afterhours_multiplier=?, afterhours_exempt_countries=?, pto_days_per_year=?, sick_days_per_year=?, currency=?, notes=? WHERE id=?`,
        [b.name, b.short_name, b.billing_model, b.monthly_rate_per_head, b.worked_hour_divisor, b.holiday_multiplier, b.ot_multiplier, b.afterhours_multiplier, b.afterhours_exempt_countries, b.pto_days_per_year, b.sick_days_per_year, b.currency, b.notes, vendorMatch[1]]);
      return res.json({ ok: true });
    }

    if (vendorMatch && method === 'DELETE') {
      await run('UPDATE vendors SET active = 0 WHERE id = ?', [vendorMatch[1]]);
      return res.json({ ok: true });
    }

    // ========== RATE TIERS ==========
    const vendorTiersMatch = path.match(/^\/vendors\/(\d+)\/rate-tiers$/);
    if (vendorTiersMatch && method === 'GET') {
      return res.json(await query('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order', [vendorTiersMatch[1]]));
    }

    if (vendorTiersMatch && method === 'POST') {
      const b = req.body;
      const result = await run('INSERT OR REPLACE INTO vendor_rate_tiers (vendor_id, role_name, hourly_rate, headcount, sort_order) VALUES (?, ?, ?, ?, ?)',
        [vendorTiersMatch[1], b.role_name, b.hourly_rate, b.headcount || 0, b.sort_order || 0]);
      return res.json({ id: Number(result.lastInsertRowid), ...b });
    }

    const tierMatch = path.match(/^\/rate-tiers\/(\d+)$/);
    if (tierMatch && method === 'PUT') {
      const b = req.body;
      await run('UPDATE vendor_rate_tiers SET role_name=?, hourly_rate=?, headcount=?, sort_order=? WHERE id=?',
        [b.role_name, b.hourly_rate, b.headcount, b.sort_order, tierMatch[1]]);
      return res.json({ ok: true });
    }

    if (tierMatch && method === 'DELETE') {
      await run('DELETE FROM vendor_rate_tiers WHERE id = ?', [tierMatch[1]]);
      return res.json({ ok: true });
    }

    // ========== FORECAST ==========
    if (path === '/forecast' && method === 'GET') {
      let sql = 'SELECT f.*, v.name as vendor_name, v.short_name as vendor_short_name, v.billing_model FROM forecast f JOIN vendors v ON f.vendor_id = v.id WHERE 1=1';
      const args = [];
      if (url.searchParams.get('vendor_id')) { sql += ' AND f.vendor_id = ?'; args.push(url.searchParams.get('vendor_id')); }
      if (url.searchParams.get('year')) { sql += " AND f.month LIKE ?"; args.push(`${url.searchParams.get('year')}-%`); }
      sql += ' ORDER BY f.month, v.name, f.role';
      return res.json(await query(sql, args));
    }

    if (path === '/forecast/summary' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      return res.json(await query(`
        SELECT f.vendor_id, v.name as vendor_name, v.short_name as vendor_short_name, v.billing_model,
          f.month, SUM(f.headcount) as total_headcount, SUM(f.total_budget) as total_budget,
          SUM(f.hours) as total_hours
        FROM forecast f JOIN vendors v ON f.vendor_id = v.id
        WHERE f.month LIKE ?
        GROUP BY f.vendor_id, f.month ORDER BY f.month, v.name
      `, [`${year}-%`]));
    }

    if (path === '/forecast' && method === 'POST') {
      const b = req.body;
      const result = await run(`INSERT OR REPLACE INTO forecast (vendor_id, month, role, headcount, rate, hours, total_budget, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [b.vendor_id, b.month, b.role || 'All', b.headcount || 0, b.rate || 0, b.hours || null, b.total_budget || 0, b.notes]);
      return res.json({ id: Number(result.lastInsertRowid), ...b });
    }

    if (path === '/forecast/bulk' && method === 'POST') {
      const { rows } = req.body;
      const stmts = rows.map(r => ({
        sql: `INSERT OR REPLACE INTO forecast (vendor_id, month, role, headcount, rate, hours, total_budget, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        args: [r.vendor_id, r.month, r.role || 'All', r.headcount || 0, r.rate || 0, r.hours || null, r.total_budget || 0, r.notes || null]
      }));
      await batch(stmts);
      return res.json({ ok: true, count: rows.length });
    }

    const forecastIdMatch = path.match(/^\/forecast\/(\d+)$/);
    if (forecastIdMatch && method === 'PUT') {
      const b = req.body;
      await run(`UPDATE forecast SET headcount=?, rate=?, hours=?, total_budget=?, notes=?, updated_at=datetime('now') WHERE id=?`,
        [b.headcount, b.rate, b.hours, b.total_budget, b.notes, forecastIdMatch[1]]);
      return res.json({ ok: true });
    }

    if (forecastIdMatch && method === 'DELETE') {
      await run('DELETE FROM forecast WHERE id = ?', [forecastIdMatch[1]]);
      return res.json({ ok: true });
    }

    // ========== ACTUALS BY ROLE ==========
    if (path === '/actuals/by-role' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      return res.json(await query(`
        SELECT i.vendor_id, i.month, il.role, il.line_type,
          SUM(il.amount) as total, SUM(il.agent_count) as headcount,
          SUM(il.regular_hours) as hours, SUM(il.ot_hours) as ot_hours
        FROM invoice_line_items il
        JOIN invoices i ON il.invoice_id = i.id
        WHERE i.month LIKE ? AND i.status != 'disputed'
        GROUP BY i.vendor_id, i.month, il.role
        ORDER BY i.month, i.vendor_id, il.role
      `, [`${year}-%`]));
    }

    // ========== INVOICES ==========
    if (path === '/invoices' && method === 'GET') {
      let sql = 'SELECT i.id, i.vendor_id, i.month, i.upload_date, i.filename, i.total_amount, i.status, i.notes, i.created_at, v.name as vendor_name, v.short_name as vendor_short_name FROM invoices i JOIN vendors v ON i.vendor_id = v.id WHERE 1=1';
      const args = [];
      if (url.searchParams.get('vendor_id')) { sql += ' AND i.vendor_id = ?'; args.push(url.searchParams.get('vendor_id')); }
      if (url.searchParams.get('month')) { sql += ' AND i.month = ?'; args.push(url.searchParams.get('month')); }
      if (url.searchParams.get('status')) { sql += ' AND i.status = ?'; args.push(url.searchParams.get('status')); }
      sql += ' ORDER BY i.month DESC, i.upload_date DESC';
      return res.json(await query(sql, args));
    }

    const invoiceIdMatch = path.match(/^\/invoices\/(\d+)$/);
    if (invoiceIdMatch && method === 'GET') {
      const invoice = await get('SELECT i.*, v.name as vendor_name FROM invoices i JOIN vendors v ON i.vendor_id = v.id WHERE i.id = ?', [invoiceIdMatch[1]]);
      if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
      const lineItems = await query('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY id', [invoiceIdMatch[1]]);
      const forecast = await get('SELECT * FROM forecast WHERE vendor_id = ? AND month = ?', [invoice.vendor_id, invoice.month]);
      return res.json({ ...invoice, line_items: lineItems, forecast });
    }

    if (path === '/invoices' && method === 'POST') {
      const b = req.body;
      const result = await run('INSERT INTO invoices (vendor_id, month, filename, file_data, total_amount, notes) VALUES (?, ?, ?, ?, ?, ?)',
        [b.vendor_id, b.month, b.filename, b.file_data, b.total_amount, b.notes]);
      return res.json({ id: Number(result.lastInsertRowid) });
    }

    // Invoice PDF
    const invoicePdfMatch = path.match(/^\/invoices\/(\d+)\/pdf$/);
    if (invoicePdfMatch && method === 'GET') {
      const invoice = await get('SELECT filename, file_data FROM invoices WHERE id = ?', [invoicePdfMatch[1]]);
      if (!invoice || !invoice.file_data) return res.status(404).json({ error: 'No PDF data' });
      const base64 = invoice.file_data.replace(/^data:application\/pdf;base64,/, '');
      const buffer = Buffer.from(base64, 'base64');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${invoice.filename}"`);
      return res.send(buffer);
    }

    // Invoice line items
    const invoiceLineItemsMatch = path.match(/^\/invoices\/(\d+)\/line-items$/);
    if (invoiceLineItemsMatch && method === 'POST') {
      const { line_items } = req.body;
      const invoiceId = invoiceLineItemsMatch[1];
      await run('DELETE FROM invoice_line_items WHERE invoice_id = ?', [invoiceId]);
      const stmts = line_items.map(li => ({
        sql: 'INSERT INTO invoice_line_items (invoice_id, description, agent_count, regular_hours, ot_hours, holiday_hours, rate, amount, line_type, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        args: [invoiceId, li.description, li.agent_count, li.regular_hours, li.ot_hours, li.holiday_hours, li.rate, li.amount, li.line_type || 'service', li.role || null]
      }));
      await batch(stmts);
      const sum = await get('SELECT SUM(amount) as total FROM invoice_line_items WHERE invoice_id = ?', [invoiceId]);
      if (sum?.total != null) {
        await run('UPDATE invoices SET total_amount = ? WHERE id = ?', [sum.total, invoiceId]);
      }
      return res.json({ ok: true, count: line_items.length });
    }

    if (invoiceIdMatch && method === 'PUT') {
      const b = req.body;
      const sets = []; const args = [];
      if (b.status !== undefined) { sets.push('status = ?'); args.push(b.status); }
      if (b.total_amount !== undefined) { sets.push('total_amount = ?'); args.push(b.total_amount); }
      if (b.notes !== undefined) { sets.push('notes = ?'); args.push(b.notes); }
      if (sets.length === 0) return res.json({ ok: true });
      args.push(invoiceIdMatch[1]);
      await run(`UPDATE invoices SET ${sets.join(', ')} WHERE id = ?`, args);
      return res.json({ ok: true });
    }

    if (invoiceIdMatch && method === 'DELETE') {
      await run('DELETE FROM invoice_line_items WHERE invoice_id = ?', [invoiceIdMatch[1]]);
      await run('DELETE FROM invoices WHERE id = ?', [invoiceIdMatch[1]]);
      return res.json({ ok: true });
    }

    // ========== HOLIDAYS ==========
    if (path === '/holidays' && method === 'GET') {
      let sql = 'SELECT h.*, v.name as vendor_name, v.short_name as vendor_short_name FROM holidays h JOIN vendors v ON h.vendor_id = v.id WHERE 1=1';
      const args = [];
      if (url.searchParams.get('vendor_id')) { sql += ' AND h.vendor_id = ?'; args.push(url.searchParams.get('vendor_id')); }
      if (url.searchParams.get('month')) { sql += ' AND h.month = ?'; args.push(url.searchParams.get('month')); }
      if (url.searchParams.get('year')) { sql += ' AND h.holiday_date LIKE ?'; args.push(url.searchParams.get('year') + '%'); }
      sql += ' ORDER BY h.holiday_date';
      return res.json(await query(sql, args));
    }

    if (path === '/holidays' && method === 'POST') {
      const b = req.body;
      const result = await run('INSERT INTO holidays (vendor_id, month, holiday_date, holiday_name, country, holiday_type, agents_required, estimated_cost, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [b.vendor_id, b.month, b.holiday_date, b.holiday_name, b.country || null, b.holiday_type || 'national', b.agents_required || 0, b.estimated_cost || 0, b.notes]);
      return res.json({ id: Number(result.lastInsertRowid) });
    }

    const holidayIdMatch = path.match(/^\/holidays\/(\d+)$/);
    if (holidayIdMatch && method === 'PUT') {
      const b = req.body;
      await run('UPDATE holidays SET holiday_date=?, holiday_name=?, country=?, holiday_type=?, agents_required=?, estimated_cost=?, notes=? WHERE id=?',
        [b.holiday_date, b.holiday_name, b.country, b.holiday_type, b.agents_required, b.estimated_cost, b.notes, holidayIdMatch[1]]);
      return res.json({ ok: true });
    }

    if (holidayIdMatch && method === 'DELETE') {
      await run('DELETE FROM holidays WHERE id = ?', [holidayIdMatch[1]]);
      return res.json({ ok: true });
    }

    if (path === '/holidays/calculate' && method === 'POST') {
      const { vendor_id, month } = req.body;
      const vendor = await get('SELECT * FROM vendors WHERE id = ?', [vendor_id]);
      if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
      const holidays = await query('SELECT * FROM holidays WHERE vendor_id = ? AND month = ? ORDER BY holiday_date', [vendor_id, month]);
      const whr = vendor.monthly_rate_per_head ? vendor.monthly_rate_per_head / vendor.worked_hour_divisor : 0;
      let total = 0;
      const breakdown = holidays.map(h => {
        const costPerAgent = whr * vendor.holiday_multiplier * 8;
        const cost = costPerAgent * (h.agents_required || 0);
        total += cost;
        return { ...h, cost_per_agent: costPerAgent, calculated_cost: cost };
      });
      return res.json({ worked_hour_rate: whr, breakdown, total, vendor_name: vendor.name });
    }

    // ========== COVERAGE ==========
    if (path === '/coverage' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      const crescendo = await get("SELECT * FROM vendors WHERE short_name = 'Crescendo' AND active = 1");
      const sirius = await get("SELECT * FROM vendors WHERE short_name = 'Sirius' AND active = 1");
      if (!crescendo || !sirius) return res.json({ error: 'Vendors not found', holidays: [] });
      const siriusTiers = await query('SELECT * FROM vendor_rate_tiers WHERE vendor_id = ? ORDER BY sort_order', [sirius.id]);
      const holidays = await query(`
        SELECT h.*, COALESCE(f.total_hc, 0) as crescendo_headcount
        FROM holidays h
        LEFT JOIN (SELECT vendor_id, month, SUM(headcount) as total_hc FROM forecast GROUP BY vendor_id, month) f
          ON h.vendor_id = f.vendor_id AND h.month = f.month
        WHERE h.holiday_date LIKE ?
        ORDER BY h.holiday_date
      `, [`${year}-%`]);
      return res.json({
        crescendo: { id: Number(crescendo.id), name: crescendo.name, short_name: crescendo.short_name },
        sirius: { id: Number(sirius.id), name: sirius.name, short_name: sirius.short_name, ot_multiplier: Number(sirius.ot_multiplier), rate_tiers: siriusTiers },
        holidays,
      });
    }

    const coverageIdMatch = path.match(/^\/coverage\/(\d+)$/);
    if (coverageIdMatch && method === 'POST') {
      const b = req.body;
      await run('UPDATE holidays SET agents_required = ?, estimated_cost = ?, notes = ? WHERE id = ?',
        [b.agents_off || 0, b.coverage_hours || 0, b.notes || null, coverageIdMatch[1]]);
      return res.json({ ok: true });
    }

    // ========== BUDGET ==========
    if (path === '/budget/summary' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      return res.json(await query(`
        SELECT v.id as vendor_id, v.name as vendor_name, v.short_name, v.billing_model, fm.month,
          COALESCE(fm.total_headcount, 0) as planned_headcount, COALESCE(fm.total_budget, 0) as total_budget,
          COALESCE(i.actual_total, 0) as actual_total,
          COALESCE(fm.total_budget, 0) - COALESCE(i.actual_total, 0) as variance
        FROM vendors v
        LEFT JOIN (SELECT vendor_id, month, SUM(headcount) as total_headcount, SUM(total_budget) as total_budget FROM forecast WHERE month LIKE ? GROUP BY vendor_id, month) fm ON v.id = fm.vendor_id
        LEFT JOIN (SELECT vendor_id, month, SUM(total_amount) as actual_total FROM invoices WHERE status != 'disputed' GROUP BY vendor_id, month) i ON v.id = i.vendor_id AND fm.month = i.month
        WHERE v.active = 1 AND fm.month IS NOT NULL
        ORDER BY fm.month, v.name
      `, [`${year}-%`]));
    }

    if (path === '/budget/dashboard' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      const totalBudget = await get("SELECT COALESCE(SUM(total_budget), 0) as total FROM forecast WHERE month LIKE ?", [`${year}-%`]);
      const totalSpent = await get("SELECT COALESCE(SUM(total_amount), 0) as total FROM invoices WHERE month LIKE ? AND status != 'disputed'", [`${year}-%`]);
      const vendorCount = await get("SELECT COUNT(*) as count FROM vendors WHERE active = 1");
      const totalHolidayCost = await get(`
        SELECT COALESCE(SUM(il.amount), 0) as total FROM invoice_line_items il
        JOIN invoices i ON il.invoice_id = i.id
        WHERE i.month LIKE ? AND i.status != 'disputed' AND il.line_type IN ('holiday', 'overtime')
      `, [`${year}-%`]);
      const vendorBreakdown = await query(`
        SELECT v.id, v.name, v.short_name, v.billing_model,
          COALESCE(f.budget, 0) as total_budget, COALESCE(i.spent, 0) as total_spent,
          COALESCE(f.budget, 0) - COALESCE(i.spent, 0) as variance,
          COALESCE(f.hc, 0) as total_headcount
        FROM vendors v
        LEFT JOIN (SELECT vendor_id, SUM(total_budget) as budget, SUM(headcount) as hc FROM forecast WHERE month LIKE ? GROUP BY vendor_id) f ON v.id = f.vendor_id
        LEFT JOIN (SELECT vendor_id, SUM(total_amount) as spent FROM invoices WHERE month LIKE ? AND status != 'disputed' GROUP BY vendor_id) i ON v.id = i.vendor_id
        WHERE v.active = 1 ORDER BY v.name
      `, [`${year}-%`, `${year}-%`]);
      const monthlyData = await query(`
        SELECT fm.month, v.short_name as vendor, COALESCE(fm.budget, 0) as budget, COALESCE(i.spent, 0) as actual
        FROM (SELECT vendor_id, month, SUM(total_budget) as budget FROM forecast WHERE month LIKE ? GROUP BY vendor_id, month) fm
        JOIN vendors v ON fm.vendor_id = v.id
        LEFT JOIN (SELECT vendor_id, month, SUM(total_amount) as spent FROM invoices WHERE status != 'disputed' GROUP BY vendor_id, month) i ON fm.vendor_id = i.vendor_id AND fm.month = i.month
        ORDER BY fm.month, v.name
      `, [`${year}-%`]);
      return res.json({
        total_budget: Number(totalBudget.total),
        total_spent: Number(totalSpent.total),
        variance: Number(totalBudget.total) - Number(totalSpent.total),
        vendor_count: Number(vendorCount.count),
        holiday_cost: Number(totalHolidayCost.total),
        vendor_breakdown: vendorBreakdown,
        monthly_data: monthlyData,
      });
    }

    if (path === '/budget/export' && method === 'GET') {
      const year = url.searchParams.get('year') || new Date().getFullYear().toString();
      const rows = await query(`
        SELECT v.name as vendor, f.month, f.role, f.headcount, f.rate, f.hours, f.total_budget,
          COALESCE(i.actual_total, 0) as actual_total
        FROM forecast f JOIN vendors v ON f.vendor_id = v.id
        LEFT JOIN (SELECT vendor_id, month, SUM(total_amount) as actual_total FROM invoices WHERE status != 'disputed' GROUP BY vendor_id, month) i
          ON f.vendor_id = i.vendor_id AND f.month = i.month
        WHERE f.month LIKE ? ORDER BY f.month, v.name, f.role
      `, [`${year}-%`]);
      const csv = ['Vendor,Month,Role,Headcount,Rate,Hours,Budget,Actual'];
      for (const r of rows) {
        csv.push(`"${r.vendor}",${r.month},"${r.role}",${r.headcount},${r.rate},${r.hours || ''},${r.total_budget},${r.actual_total}`);
      }
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=bpo-budget-${year}.csv`);
      return res.send(csv.join('\n'));
    }

    // ========== USERS ==========
    if (path === '/users' && method === 'GET') {
      return res.json(await query('SELECT * FROM users ORDER BY name'));
    }
    if (path === '/users' && method === 'POST') {
      const b = req.body;
      const result = await run('INSERT INTO users (name, email, role) VALUES (?, ?, ?)', [b.name, b.email, b.role]);
      return res.json({ id: Number(result.lastInsertRowid), ...b });
    }
    const userIdMatch = path.match(/^\/users\/(\d+)$/);
    if (userIdMatch && method === 'DELETE') {
      await run('DELETE FROM users WHERE id = ?', [userIdMatch[1]]);
      return res.json({ ok: true });
    }

    return res.status(404).json({ error: 'Not found', path });
  } catch (error) {
    console.error('API Error:', error);
    return res.status(500).json({ error: error.message, stack: process.env.NODE_ENV !== 'production' ? error.stack : undefined });
  }
};
