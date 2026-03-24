import { useState, useMemo } from 'react';
import { useApi, apiPost, apiPut, apiDelete } from '../hooks/useApi';
import { formatCurrency, MONTHS, getMonthsForYear } from '../lib/constants';

export default function Forecast() {
  const [year, setYear] = useState(new Date().getFullYear().toString());
  const { data: forecast, refetch } = useApi(`/forecast?year=${year}`, [year]);
  const { data: vendors } = useApi('/vendors');
  const { data: invoices } = useApi(`/invoices?year=${year}`, [year]);
  const { data: roleActuals } = useApi(`/actuals/by-role?year=${year}`, [year]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [expandedVendor, setExpandedVendor] = useState({});

  const months = getMonthsForYear(parseInt(year));

  // Invoice totals: vendor_id-month -> total
  const invoiceTotals = useMemo(() => {
    const a = {};
    (invoices || []).forEach(inv => {
      const key = `${inv.vendor_id}-${inv.month}`;
      a[key] = (a[key] || 0) + (inv.total_amount || 0);
    });
    return a;
  }, [invoices]);

  // Role-level actuals: vendor_id-month-role -> { total, headcount, hours }
  const roleActualMap = useMemo(() => {
    const a = {};
    (roleActuals || []).forEach(r => {
      const key = `${r.vendor_id}-${r.month}-${r.role}`;
      a[key] = r;
      // Also group by vendor-month for listing all roles
      const monthKey = `${r.vendor_id}-${r.month}`;
      if (!a[monthKey]) a[monthKey] = [];
      if (Array.isArray(a[monthKey])) a[monthKey].push(r);
    });
    return a;
  }, [roleActuals]);

  // Build grid: vendor -> role -> month -> forecast row
  const grid = useMemo(() => {
    const g = {};
    (vendors || []).forEach(v => { g[v.id] = { vendor: v, roles: {}, monthTotals: {} }; });
    (forecast || []).forEach(f => {
      if (!g[f.vendor_id]) return;
      if (!g[f.vendor_id].roles[f.role]) g[f.vendor_id].roles[f.role] = {};
      g[f.vendor_id].roles[f.role][f.month] = f;
      if (!g[f.vendor_id].monthTotals[f.month]) g[f.vendor_id].monthTotals[f.month] = { budget: 0, headcount: 0, hours: 0 };
      g[f.vendor_id].monthTotals[f.month].budget += f.total_budget || 0;
      g[f.vendor_id].monthTotals[f.month].headcount += f.headcount || 0;
      g[f.vendor_id].monthTotals[f.month].hours += f.hours || 0;
    });
    return g;
  }, [vendors, forecast]);

  const toggleVendor = (id) => setExpandedVendor(prev => ({ ...prev, [id]: !prev[id] }));

  const openEdit = (row) => {
    setForm({ headcount: row.headcount || 0, rate: row.rate || 0, hours: row.hours || '', total_budget: row.total_budget || 0, notes: row.notes || '' });
    setEditing(row);
  };

  const openNew = (vendorId, month) => {
    const vendor = (vendors || []).find(v => v.id === vendorId);
    setForm({ role: '', headcount: 0, rate: 0, hours: '', total_budget: 0, notes: '' });
    setEditing({ vendor_id: vendorId, month, isNew: true, billing_model: vendor?.billing_model });
  };

  const save = async () => {
    const body = {
      vendor_id: editing.vendor_id, month: editing.month,
      role: editing.isNew ? form.role : editing.role,
      headcount: parseFloat(form.headcount) || 0, rate: parseFloat(form.rate) || 0,
      hours: form.hours ? parseFloat(form.hours) : null,
      total_budget: parseFloat(form.total_budget) || 0, notes: form.notes || null,
    };
    if (editing.id) await apiPut(`/forecast/${editing.id}`, body);
    else await apiPost('/forecast', body);
    setEditing(null);
    refetch();
  };

  const remove = async (id) => {
    if (!confirm('Delete this forecast entry?')) return;
    await apiDelete(`/forecast/${id}`);
    setEditing(null);
    refetch();
  };

  const updateForm = (field, value) => {
    const updated = { ...form, [field]: value };
    if (field === 'headcount' || field === 'rate') {
      const hc = parseFloat(field === 'headcount' ? value : updated.headcount) || 0;
      const rate = parseFloat(field === 'rate' ? value : updated.rate) || 0;
      updated.total_budget = (updated.hours ? parseFloat(updated.hours) * rate : hc * rate).toFixed(2);
    }
    if (field === 'hours') {
      const hrs = parseFloat(value) || 0;
      const rate = parseFloat(updated.rate) || 0;
      if (hrs > 0) updated.total_budget = (hrs * rate).toFixed(2);
    }
    setForm(updated);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">Forecast by Role</h1>
        <div className="flex items-center gap-3">
          <button onClick={() => setYear(String(parseInt(year) - 1))} className="px-2 py-1 text-sm text-neutral-500 hover:text-black">&larr;</button>
          <span className="text-lg font-bold">{year}</span>
          <button onClick={() => setYear(String(parseInt(year) + 1))} className="px-2 py-1 text-sm text-neutral-500 hover:text-black">&rarr;</button>
        </div>
      </div>

      {Object.values(grid).map(({ vendor, roles, monthTotals }) => {
        const isExpanded = expandedVendor[vendor.id];
        const isHourly = vendor.billing_model === 'hourly';
        let vendorYearBudget = 0;
        let vendorYearActual = 0;

        return (
          <div key={vendor.id} className="bg-white rounded-xl border border-neutral-200 mb-6 overflow-x-auto">
            <table className="w-full budget-table">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-white z-10 min-w-[180px]">
                    <button onClick={() => toggleVendor(vendor.id)} className="flex items-center gap-2 text-left w-full">
                      <span className={`transform transition-transform ${isExpanded ? 'rotate-90' : ''}`}>&#9654;</span>
                      {vendor.short_name || vendor.name}
                      <span className="text-xs font-normal text-neutral-400 ml-1">({isHourly ? 'hourly' : 'monthly'})</span>
                    </button>
                  </th>
                  {months.map(m => {
                    const mt = monthTotals[m];
                    const actual = invoiceTotals[`${vendor.id}-${m}`] || 0;
                    const budget = mt?.budget || 0;
                    vendorYearBudget += budget;
                    vendorYearActual += actual;
                    const variance = budget - actual;
                    const hasActual = actual > 0;
                    return (
                      <th key={m} className="min-w-[140px] text-center font-normal align-top">
                        <div className="text-xs text-neutral-400">{MONTHS[parseInt(m.split('-')[1]) - 1].substring(0, 3)}</div>
                        <div className="font-semibold text-sm">{formatCurrency(budget)}</div>
                        {hasActual && (
                          <>
                            <div className="text-xs text-neutral-500">Actual: {formatCurrency(actual)}</div>
                            <div className={`text-xs font-medium ${variance >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                              {variance >= 0 ? '+' : ''}{formatCurrency(variance)}
                            </div>
                          </>
                        )}
                        {!hasActual && (
                          <div className="text-xs text-neutral-400">
                            {mt ? `${mt.headcount} HC` : ''}
                          </div>
                        )}
                      </th>
                    );
                  })}
                  <th className="min-w-[130px] text-center">
                    <div className="text-xs text-neutral-400">Year Total</div>
                    <div className="font-bold">{formatCurrency(vendorYearBudget)}</div>
                    {vendorYearActual > 0 && (
                      <div className="text-xs text-neutral-500">Actual: {formatCurrency(vendorYearActual)}</div>
                    )}
                  </th>
                </tr>
              </thead>

              {/* Expanded: show forecast roles AND actual role detail */}
              {isExpanded && (
                <tbody>
                  {/* Forecast role rows */}
                  <tr className="bg-neutral-50">
                    <td className="sticky left-0 bg-neutral-50 text-xs font-semibold text-neutral-500 pl-8 uppercase" colSpan={1}>Budget by Role</td>
                    {months.map(m => <td key={m} />)}
                    <td />
                  </tr>
                  {Object.entries(roles).sort().map(([role, mdata]) => {
                    let roleYearTotal = 0;
                    return (
                      <tr key={role} className="border-t border-neutral-100">
                        <td className="sticky left-0 bg-white text-sm pl-8 text-neutral-600">{role}</td>
                        {months.map(m => {
                          const f = mdata[m];
                          if (f) roleYearTotal += f.total_budget;
                          return (
                            <td key={m} className="text-center text-sm">
                              {f ? (
                                <button onClick={() => openEdit(f)} className="hover:bg-neutral-50 px-1 py-1 rounded w-full text-right">
                                  <span className="text-xs text-neutral-400">
                                    {f.headcount} {isHourly && f.hours ? `/ ${f.hours}h` : 'HC'}
                                  </span>
                                  <br />
                                  <span className="text-xs font-medium">{formatCurrency(f.total_budget)}</span>
                                </button>
                              ) : <span className="text-neutral-200">-</span>}
                            </td>
                          );
                        })}
                        <td className="text-center text-sm font-medium">{formatCurrency(roleYearTotal)}</td>
                      </tr>
                    );
                  })}

                  {/* Actual role rows */}
                  <tr className="bg-neutral-50">
                    <td className="sticky left-0 bg-neutral-50 text-xs font-semibold text-neutral-500 pl-8 uppercase" colSpan={1}>Actual by Role</td>
                    {months.map(m => <td key={m} />)}
                    <td />
                  </tr>
                  {(() => {
                    // Collect all actual roles for this vendor
                    const actualRoles = new Set();
                    months.forEach(m => {
                      const key = `${vendor.id}-${m}`;
                      const items = roleActualMap[key];
                      if (Array.isArray(items)) items.forEach(r => actualRoles.add(r.role));
                    });
                    return [...actualRoles].sort().map(role => {
                      let roleYearTotal = 0;
                      return (
                        <tr key={`actual-${role}`} className="border-t border-neutral-100">
                          <td className="sticky left-0 bg-white text-sm pl-8 text-neutral-500 italic">{role || 'Unclassified'}</td>
                          {months.map(m => {
                            const key = `${vendor.id}-${m}-${role}`;
                            const a = roleActualMap[key];
                            if (a) roleYearTotal += a.total;
                            return (
                              <td key={m} className="text-center text-sm">
                                {a ? (
                                  <div className="px-1 py-1">
                                    {a.headcount ? <span className="text-xs text-neutral-400">{a.headcount} HC</span> : null}
                                    {a.hours ? <span className="text-xs text-neutral-400">{a.hours}h</span> : null}
                                    {a.ot_hours ? <span className="text-xs text-orange-400 ml-1">+{a.ot_hours}h OT</span> : null}
                                    <br />
                                    <span className={`text-xs font-medium ${a.total < 0 ? 'text-red-500' : ''}`}>{formatCurrency(a.total)}</span>
                                  </div>
                                ) : <span className="text-neutral-200">-</span>}
                              </td>
                            );
                          })}
                          <td className={`text-center text-sm font-medium ${roleYearTotal < 0 ? 'text-red-500' : ''}`}>
                            {formatCurrency(roleYearTotal)}
                          </td>
                        </tr>
                      );
                    });
                  })()}

                  {/* Invoice total row */}
                  <tr className="border-t-2 border-neutral-300 bg-neutral-50 font-semibold">
                    <td className="sticky left-0 bg-neutral-50 text-sm pl-8">Invoice Total</td>
                    {months.map(m => {
                      const actual = invoiceTotals[`${vendor.id}-${m}`] || 0;
                      return (
                        <td key={m} className="text-center text-sm">
                          {actual > 0 ? formatCurrency(actual) : <span className="text-neutral-300">-</span>}
                        </td>
                      );
                    })}
                    <td className="text-center text-sm">{formatCurrency(vendorYearActual)}</td>
                  </tr>

                  {/* Add role */}
                  <tr className="border-t border-neutral-100">
                    <td className="sticky left-0 bg-white text-sm pl-8" colSpan={months.length + 2}>
                      <button onClick={() => openNew(vendor.id, months[0])} className="text-neutral-400 hover:text-neutral-600 text-xs py-1">
                        + Add forecast role
                      </button>
                    </td>
                  </tr>
                </tbody>
              )}
            </table>
          </div>
        );
      })}

      {/* Grand Total */}
      {(() => {
        let grandBudget = 0, grandActual = 0;
        Object.values(grid).forEach(({ vendor, monthTotals }) => {
          months.forEach(m => {
            grandBudget += monthTotals[m]?.budget || 0;
            grandActual += invoiceTotals[`${vendor.id}-${m}`] || 0;
          });
        });
        const grandVariance = grandBudget - grandActual;
        return (
          <div className="bg-neutral-900 text-white rounded-xl p-4 flex items-center justify-between">
            <span className="font-bold">{year} Total Budget</span>
            <div className="flex gap-8 text-sm">
              <div><span className="text-neutral-400">Budget:</span> <span className="font-bold">{formatCurrency(grandBudget)}</span></div>
              <div><span className="text-neutral-400">Actual YTD:</span> <span className="font-bold">{formatCurrency(grandActual)}</span></div>
              <div>
                <span className="text-neutral-400">Variance:</span>{' '}
                <span className={`font-bold ${grandVariance >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {grandVariance >= 0 ? '+' : ''}{formatCurrency(grandVariance)}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setEditing(null)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-sm" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-1">{editing.isNew ? 'Add Role' : editing.role}</h2>
            <p className="text-sm text-neutral-500 mb-4">
              {(vendors || []).find(v => v.id === editing.vendor_id)?.short_name} &mdash; {MONTHS[parseInt(editing.month.split('-')[1]) - 1]} {editing.month.split('-')[0]}
            </p>
            <div className="space-y-3">
              {editing.isNew && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Role Name</label>
                  <input type="text" value={form.role || ''} onChange={e => setForm({...form, role: e.target.value})}
                    className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="e.g. Honduran Agent" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Headcount</label>
                <input type="number" value={form.headcount} onChange={e => updateForm('headcount', e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Rate ($)</label>
                <input type="number" step="0.01" value={form.rate} onChange={e => updateForm('rate', e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              {(editing.billing_model === 'hourly' || editing.hours != null) && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Hours</label>
                  <input type="number" value={form.hours} onChange={e => updateForm('hours', e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Total Budget ($)</label>
                <input type="number" step="0.01" value={form.total_budget} onChange={e => setForm({...form, total_budget: e.target.value})}
                  className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Notes</label>
                <input type="text" value={form.notes} onChange={e => setForm({...form, notes: e.target.value})}
                  className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-between mt-4">
              {editing.id && <button onClick={() => remove(editing.id)} className="text-xs text-red-500 hover:underline">Delete</button>}
              <div className="flex gap-3 ml-auto">
                <button onClick={() => setEditing(null)} className="px-4 py-2 text-sm text-neutral-600">Cancel</button>
                <button onClick={save} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">Save</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
