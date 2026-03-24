import { useState, useMemo } from 'react';
import { useApi, apiPost, apiPut, apiDelete } from '../hooks/useApi';
import { formatCurrency, formatMonth, HOLIDAY_TYPES, monthKey } from '../lib/constants';

export default function Holidays() {
  const [year, setYear] = useState(new Date().getFullYear().toString());
  const [vendorFilter, setVendorFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [view, setView] = useState('coverage');
  const { data: vendors } = useApi('/vendors');
  const { data: allHolidays, refetch } = useApi(`/holidays?year=${year}`, [year]);
  const { data: coverageData } = useApi(`/coverage?year=${year}`, [year]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ vendor_id: '', holiday_date: '', holiday_name: '', country: '', holiday_type: 'national', agents_required: 0, notes: '' });

  // Coverage planner state — per-holiday inputs
  const [coverageInputs, setCoverageInputs] = useState({}); // { [holidayId]: { agentsOff, siriusOt } }
  const [globalTierId, setGlobalTierId] = useState(null);
  const [showExport, setShowExport] = useState(false);
  const [exportMonth, setExportMonth] = useState('');
  const [copied, setCopied] = useState(false);

  const siriusTiers = coverageData?.sirius?.rate_tiers || [];
  const defaultTier = siriusTiers.find(t => t.role_name === 'Agent') || siriusTiers[0];
  const activeTierId = globalTierId ?? defaultTier?.id;
  const activeRate = siriusTiers.find(t => t.id === activeTierId)?.hourly_rate || defaultTier?.hourly_rate || 10.95;
  const activeTierName = siriusTiers.find(t => t.id === activeTierId)?.role_name || 'Agent';
  const siriusOtMult = coverageData?.sirius?.ot_multiplier || 1.0;

  // Filter holidays
  const holidays = useMemo(() => {
    let list = allHolidays || [];
    if (vendorFilter) list = list.filter(h => String(h.vendor_id) === vendorFilter);
    if (countryFilter) list = list.filter(h => h.country === countryFilter);
    return list;
  }, [allHolidays, vendorFilter, countryFilter]);

  const countries = useMemo(() => {
    const set = new Set((allHolidays || []).map(h => h.country).filter(Boolean));
    return [...set].sort();
  }, [allHolidays]);

  // Group holidays by month
  const byMonth = useMemo(() => {
    const groups = {};
    for (const h of holidays) {
      const month = h.holiday_date?.substring(0, 7);
      if (!month) continue;
      if (!groups[month]) groups[month] = [];
      groups[month].push(h);
    }
    return groups;
  }, [holidays]);

  // Input helpers
  const getInput = (hId) => coverageInputs[hId] || { agentsOff: '', siriusOt: '' };
  const setInput = (hId, field, val) => {
    setCoverageInputs(prev => ({ ...prev, [hId]: { ...getInput(hId), [field]: val } }));
  };

  // Calculate per-holiday coverage
  const calcCoverage = (h) => {
    const inp = getInput(h.id);
    const agentsOff = parseInt(inp.agentsOff) || 0;
    const siriusOt = parseInt(inp.siriusOt) || 0;
    const hoursNeeded = agentsOff * 8;
    const otHours = siriusOt * 8;
    const otCost = otHours * activeRate * siriusOtMult;
    const gap = hoursNeeded - otHours; // positive = still short, negative = over-covered
    return { agentsOff, siriusOt, hoursNeeded, otHours, otCost, gap };
  };

  // Month totals
  const monthTotals = useMemo(() => {
    const totals = {};
    for (const [month, hols] of Object.entries(byMonth)) {
      let totalHoursNeeded = 0, totalOtHours = 0, totalOtCost = 0;
      for (const h of hols) {
        const c = calcCoverage(h);
        totalHoursNeeded += c.hoursNeeded;
        totalOtHours += c.otHours;
        totalOtCost += c.otCost;
      }
      totals[month] = { totalHoursNeeded, totalOtHours, totalOtCost, gap: totalHoursNeeded - totalOtHours, holidayCount: hols.length };
    }
    return totals;
  }, [byMonth, coverageInputs, activeTierId, activeRate]);

  // Grand total
  const grandTotal = useMemo(() => {
    let hoursNeeded = 0, otHours = 0, otCost = 0;
    for (const t of Object.values(monthTotals)) {
      hoursNeeded += t.totalHoursNeeded;
      otHours += t.totalOtHours;
      otCost += t.totalOtCost;
    }
    return { hoursNeeded, otHours, otCost, gap: hoursNeeded - otHours };
  }, [monthTotals]);

  // CRUD
  const openNew = () => {
    setForm({ vendor_id: '', holiday_date: '', holiday_name: '', country: '', holiday_type: 'national', agents_required: 0, notes: '' });
    setEditing(null);
    setShowForm(true);
  };

  const openEdit = (h) => {
    setForm({ vendor_id: String(h.vendor_id), holiday_date: h.holiday_date, holiday_name: h.holiday_name, country: h.country || '', holiday_type: h.holiday_type, agents_required: h.agents_required, notes: h.notes || '' });
    setEditing(h.id);
    setShowForm(true);
  };

  const save = async () => {
    const body = { ...form, vendor_id: parseInt(form.vendor_id), agents_required: parseInt(form.agents_required) || 0, month: form.holiday_date.substring(0, 7), country: form.country || null, estimated_cost: 0 };
    if (editing) await apiPut(`/holidays/${editing}`, body);
    else await apiPost('/holidays', body);
    setShowForm(false);
    refetch();
  };

  const remove = async (id) => {
    if (!confirm('Delete this holiday?')) return;
    await apiDelete(`/holidays/${id}`);
    refetch();
  };

  // Export
  const generateOTRequest = (month) => {
    const hols = byMonth[month] || [];
    const lines = [];
    lines.push(`OT Coverage Request — ${formatMonth(month)}`);
    lines.push(`Covering Vendor: Sirius`);
    lines.push(`Rate: ${activeTierName} @ ${formatCurrency(activeRate)}/hr (${siriusOtMult}x OT)`);
    lines.push('');
    lines.push('Date         Holiday                          Country        Vendor      Off   OT Agents   OT Hours   Cost');
    lines.push('─'.repeat(120));

    let totalOtHours = 0, totalOtCost = 0;
    for (const h of hols) {
      const c = calcCoverage(h);
      if (c.siriusOt === 0) continue;
      totalOtHours += c.otHours;
      totalOtCost += c.otCost;
      const vName = getVendorName(h.vendor_id);
      lines.push(`${h.holiday_date}   ${(h.holiday_name || '').padEnd(35)} ${(h.country || '—').padEnd(15)} ${vName.padEnd(12)} ${String(c.agentsOff).padStart(3)}   ${String(c.siriusOt).padStart(9)}   ${String(c.otHours + 'h').padStart(8)}   ${formatCurrency(c.otCost)}`);
    }

    if (totalOtHours === 0) {
      lines.push('(No Sirius OT agents assigned yet — fill in the "Sirius OT" column)');
    }

    lines.push('');
    lines.push(`Total OT: ${totalOtHours}h  |  ${formatCurrency(totalOtCost)}`);
    return lines.join('\n');
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getVendorName = (vendorId) => {
    const v = (vendors || []).find(vd => vd.id === vendorId);
    return v?.short_name || v?.name || '—';
  };

  const countryBadge = (country) => {
    if (!country) return null;
    const colors = {
      'Philippines': 'bg-blue-50 text-blue-700',
      'South Africa': 'bg-green-50 text-green-700',
      'Honduras': 'bg-amber-50 text-amber-700',
      'Egypt': 'bg-purple-50 text-purple-700',
    };
    return <span className={`text-xs px-2 py-0.5 rounded ${colors[country] || 'bg-neutral-100 text-neutral-600'}`}>{country}</span>;
  };

  const vendorBadge = (vendorId) => {
    const name = getVendorName(vendorId);
    const color = name === 'Crescendo' ? 'bg-indigo-50 text-indigo-700' : 'bg-teal-50 text-teal-700';
    return <span className={`text-xs px-2 py-0.5 rounded ${color}`}>{name}</span>;
  };

  const gapBadge = (gap) => {
    if (gap === 0) return <span className="text-xs font-semibold text-green-600 bg-green-50 px-2 py-0.5 rounded">✓ Covered</span>;
    if (gap > 0) return <span className="text-xs font-semibold text-red-600 bg-red-50 px-2 py-0.5 rounded">−{gap}h short</span>;
    return <span className="text-xs font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">+{Math.abs(gap)}h extra</span>;
  };

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Holidays & OT Calculator</h1>
          <p className="text-sm text-neutral-500 mt-1">Plan OT coverage across vendors — offset agents off with Sirius OT</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={year} onChange={e => setYear(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            {[2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={openNew} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">
            + Add Holiday
          </button>
        </div>
      </div>

      {/* Filters & View Toggle */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex gap-2">
          <select value={vendorFilter} onChange={e => setVendorFilter(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="">All Vendors</option>
            {(vendors || []).map(v => <option key={v.id} value={v.id}>{v.short_name || v.name}</option>)}
          </select>
          <select value={countryFilter} onChange={e => setCountryFilter(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="">All Countries</option>
            {countries.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="flex bg-neutral-200 rounded-lg p-0.5">
          <button onClick={() => setView('coverage')} className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${view === 'coverage' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500'}`}>
            Coverage Planner
          </button>
          <button onClick={() => setView('list')} className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${view === 'list' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500'}`}>
            Holiday List
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-5 gap-3 mb-4">
        <SummaryCard label="TOTAL HOLIDAYS" value={holidays.length} />
        <SummaryCard label="HOURS NEEDED" value={grandTotal.hoursNeeded > 0 ? `${grandTotal.hoursNeeded}h` : '—'} />
        <SummaryCard label="SIRIUS OT HOURS" value={grandTotal.otHours > 0 ? `${grandTotal.otHours}h` : '—'} />
        <SummaryCard label="COVERAGE GAP" value={grandTotal.hoursNeeded > 0 ? (grandTotal.gap === 0 ? '✓ Fully Covered' : grandTotal.gap > 0 ? `${grandTotal.gap}h short` : `+${Math.abs(grandTotal.gap)}h extra`) : '—'}
          color={grandTotal.gap === 0 ? 'green' : grandTotal.gap > 0 ? 'red' : 'blue'} />
        <SummaryCard label="SIRIUS OT COST" value={formatCurrency(grandTotal.otCost)} highlight />
      </div>

      {/* =================== COVERAGE VIEW =================== */}
      {view === 'coverage' && (
        <>
          {/* Rate Tier Selector */}
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-5 flex items-center gap-3">
            <span className="text-xs font-semibold text-blue-700 uppercase whitespace-nowrap">Sirius OT Rate:</span>
            <div className="flex flex-wrap gap-1.5">
              {siriusTiers.map(t => (
                <button key={t.id} onClick={() => setGlobalTierId(t.id)}
                  className={`text-xs px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
                    t.id === activeTierId
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-blue-700 border-blue-300 hover:bg-blue-100'
                  }`}>
                  {t.role_name} — ${t.hourly_rate}/hr
                </button>
              ))}
            </div>
            <span className="text-xs text-blue-500 ml-auto">OT at {siriusOtMult}x</span>
          </div>

          {/* How it works */}
          <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3 mb-5 text-xs text-neutral-500">
            <strong className="text-neutral-700">How it works:</strong> Enter how many agents are off per holiday, then enter how many Sirius agents will work OT to cover. The gap shows if you're fully covered, short, or have extra capacity.
          </div>

          {/* Month sections */}
          {Object.entries(byMonth).map(([month, hols]) => {
            const mt = monthTotals[month] || {};
            return (
              <div key={month} className="mb-5">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-3">
                    <h2 className="text-lg font-bold text-neutral-800">{formatMonth(month)}</h2>
                    <span className="text-xs text-neutral-400">{hols.length} holiday{hols.length !== 1 ? 's' : ''}</span>
                    {mt.totalHoursNeeded > 0 && gapBadge(mt.gap)}
                  </div>
                  <div className="flex items-center gap-3">
                    {mt.totalOtCost > 0 && (
                      <span className="text-sm font-semibold bg-neutral-100 px-3 py-1 rounded-lg">
                        {mt.totalOtHours}h OT &middot; {formatCurrency(mt.totalOtCost)}
                      </span>
                    )}
                    <button onClick={() => { setExportMonth(month); setShowExport(true); setCopied(false); }}
                      className="text-xs border border-neutral-300 text-neutral-600 px-3 py-1.5 rounded-lg hover:bg-neutral-50">
                      Export OT Request
                    </button>
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-neutral-200 overflow-x-auto">
                  <table className="w-full budget-table text-sm">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Holiday</th>
                        <th>Country</th>
                        <th>Vendor</th>
                        <th className="text-center bg-red-50">Agents Off</th>
                        <th className="text-center bg-red-50">Hours Needed</th>
                        <th className="text-center bg-teal-50">Sirius OT Agents</th>
                        <th className="text-center bg-teal-50">OT Hours</th>
                        <th className="text-center">Gap</th>
                        <th className="text-right bg-teal-50">OT Cost</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {hols.map(h => {
                        const c = calcCoverage(h);
                        return (
                          <tr key={h.id}>
                            <td className="font-medium text-neutral-600 whitespace-nowrap">{h.holiday_date}</td>
                            <td className="font-medium">{h.holiday_name}</td>
                            <td>{countryBadge(h.country)}</td>
                            <td>{vendorBadge(h.vendor_id)}</td>
                            {/* Agents Off */}
                            <td className="text-center bg-red-50/30">
                              <input type="number" min="0"
                                value={getInput(h.id).agentsOff}
                                onChange={e => setInput(h.id, 'agentsOff', e.target.value)}
                                className="w-14 border border-red-200 rounded px-2 py-1 text-sm text-center focus:ring-red-300 focus:border-red-300"
                                placeholder="0" />
                            </td>
                            {/* Hours Needed */}
                            <td className="text-center text-red-600 bg-red-50/30 font-medium">
                              {c.hoursNeeded > 0 ? `${c.hoursNeeded}h` : '—'}
                            </td>
                            {/* Sirius OT Agents */}
                            <td className="text-center bg-teal-50/30">
                              <input type="number" min="0"
                                value={getInput(h.id).siriusOt}
                                onChange={e => setInput(h.id, 'siriusOt', e.target.value)}
                                className="w-14 border border-teal-200 rounded px-2 py-1 text-sm text-center focus:ring-teal-300 focus:border-teal-300"
                                placeholder="0" />
                            </td>
                            {/* OT Hours */}
                            <td className="text-center text-teal-600 bg-teal-50/30 font-medium">
                              {c.otHours > 0 ? `${c.otHours}h` : '—'}
                            </td>
                            {/* Gap */}
                            <td className="text-center">
                              {c.hoursNeeded > 0 || c.otHours > 0 ? gapBadge(c.gap) : '—'}
                            </td>
                            {/* OT Cost */}
                            <td className="text-right font-medium bg-teal-50/30">
                              {c.otCost > 0 ? formatCurrency(c.otCost) : '—'}
                            </td>
                            <td>
                              <button onClick={() => openEdit(h)} className="text-xs text-blue-600 hover:underline mr-1">Edit</button>
                              <button onClick={() => remove(h.id)} className="text-xs text-red-500 hover:underline">Del</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {(mt.totalHoursNeeded > 0 || mt.totalOtHours > 0) && (
                      <tfoot>
                        <tr className="font-bold border-t-2">
                          <td colSpan={4} className="text-right">Month Total:</td>
                          <td className="text-center bg-red-50/30"></td>
                          <td className="text-center text-red-600 bg-red-50/30">{mt.totalHoursNeeded}h</td>
                          <td className="text-center bg-teal-50/30"></td>
                          <td className="text-center text-teal-600 bg-teal-50/30">{mt.totalOtHours}h</td>
                          <td className="text-center">{gapBadge(mt.gap)}</td>
                          <td className="text-right bg-teal-50/30">{formatCurrency(mt.totalOtCost)}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            );
          })}

          {holidays.length === 0 && (
            <div className="text-center py-16 text-neutral-400">No holidays found for {year}. Click "+ Add Holiday" to get started.</div>
          )}

          {/* Grand Total Bar */}
          {(grandTotal.hoursNeeded > 0 || grandTotal.otHours > 0) && (
            <div className="bg-neutral-900 text-white rounded-xl p-5 mt-2 flex items-center justify-between">
              <div className="flex items-center gap-8">
                <div>
                  <div className="text-xs text-neutral-400 uppercase">Hours Needed</div>
                  <div className="text-xl font-bold mt-0.5 text-red-400">{grandTotal.hoursNeeded}h</div>
                </div>
                <div className="text-2xl text-neutral-600">→</div>
                <div>
                  <div className="text-xs text-neutral-400 uppercase">Sirius OT</div>
                  <div className="text-xl font-bold mt-0.5 text-teal-400">{grandTotal.otHours}h</div>
                </div>
                <div className="text-2xl text-neutral-600">=</div>
                <div>
                  <div className="text-xs text-neutral-400 uppercase">Coverage</div>
                  <div className={`text-xl font-bold mt-0.5 ${grandTotal.gap === 0 ? 'text-green-400' : grandTotal.gap > 0 ? 'text-red-400' : 'text-blue-400'}`}>
                    {grandTotal.gap === 0 ? '✓ Fully Covered' : grandTotal.gap > 0 ? `${grandTotal.gap}h short` : `+${Math.abs(grandTotal.gap)}h extra`}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-neutral-400 uppercase">Total OT Cost</div>
                <div className="text-2xl font-bold mt-0.5">{formatCurrency(grandTotal.otCost)}</div>
              </div>
            </div>
          )}
        </>
      )}

      {/* =================== LIST VIEW =================== */}
      {view === 'list' && (
        <div className="bg-white rounded-xl border border-neutral-200">
          <table className="w-full budget-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Holiday</th>
                <th>Country</th>
                <th>Vendor</th>
                <th>Type</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {holidays.map(h => (
                <tr key={h.id}>
                  <td className="font-medium">{h.holiday_date}</td>
                  <td className="font-medium">{h.holiday_name}</td>
                  <td>{countryBadge(h.country)}</td>
                  <td>{vendorBadge(h.vendor_id)}</td>
                  <td><span className="text-xs bg-neutral-100 px-2 py-0.5 rounded">{HOLIDAY_TYPES[h.holiday_type] || h.holiday_type}</span></td>
                  <td>
                    <button onClick={() => openEdit(h)} className="text-xs text-blue-600 hover:underline mr-2">Edit</button>
                    <button onClick={() => remove(h.id)} className="text-xs text-red-500 hover:underline">Del</button>
                  </td>
                </tr>
              ))}
              {holidays.length === 0 && (
                <tr><td colSpan={6} className="text-center text-neutral-400 py-8">No holidays for this period.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add/Edit Holiday Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowForm(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-md" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-4">{editing ? 'Edit Holiday' : 'Add Holiday'}</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Vendor</label>
                <select value={form.vendor_id} onChange={e => setForm({...form, vendor_id: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="">Select vendor...</option>
                  {(vendors || []).map(v => <option key={v.id} value={v.id}>{v.short_name || v.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Date</label>
                <input type="date" value={form.holiday_date} onChange={e => setForm({...form, holiday_date: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Holiday Name</label>
                <input type="text" value={form.holiday_name} onChange={e => setForm({...form, holiday_name: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Country</label>
                <select value={form.country} onChange={e => setForm({...form, country: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="">Select country...</option>
                  <option value="Honduras">Honduras</option>
                  <option value="Philippines">Philippines</option>
                  <option value="South Africa">South Africa</option>
                  <option value="Egypt">Egypt</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Type</label>
                <select value={form.holiday_type} onChange={e => setForm({...form, holiday_type: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm">
                  {Object.entries(HOLIDAY_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Notes</label>
                <input type="text" value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-4">
              <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-neutral-600">Cancel</button>
              <button onClick={save} disabled={!form.vendor_id || !form.holiday_date || !form.holiday_name}
                className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50">
                {editing ? 'Save' : 'Add Holiday'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Modal */}
      {showExport && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowExport(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-2xl max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">OT Request — {formatMonth(exportMonth)}</h2>
              <button onClick={() => copyToClipboard(generateOTRequest(exportMonth))}
                className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">
                {copied ? 'Copied!' : 'Copy to Clipboard'}
              </button>
            </div>
            <pre className="bg-neutral-50 border rounded-lg p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto">
              {generateOTRequest(exportMonth)}
            </pre>
            <div className="flex justify-end mt-4">
              <button onClick={() => setShowExport(false)} className="px-4 py-2 text-sm text-neutral-600">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({ label, value, highlight, color }) {
  const colorMap = {
    red: 'bg-red-50 border-red-200 text-red-600',
    green: 'bg-green-50 border-green-200 text-green-600',
    blue: 'bg-blue-50 border-blue-200 text-blue-600',
    indigo: 'bg-indigo-50 border-indigo-200 text-indigo-600',
    teal: 'bg-teal-50 border-teal-200 text-teal-600',
  };
  const bg = highlight ? 'bg-fi-yellow border-fi-yellow' : color && colorMap[color] ? colorMap[color].split(' ').slice(0, 2).join(' ') : 'bg-white border-neutral-200';
  const textColor = highlight ? 'text-black/60' : color && colorMap[color] ? colorMap[color].split(' ')[2] : 'text-neutral-500';
  const valColor = highlight ? 'text-black' : 'text-neutral-900';
  return (
    <div className={`rounded-xl border p-3 ${bg}`}>
      <div className={`text-xs font-semibold uppercase ${textColor}`}>{label}</div>
      <div className={`text-xl font-bold mt-1 ${valColor}`}>{value}</div>
    </div>
  );
}
