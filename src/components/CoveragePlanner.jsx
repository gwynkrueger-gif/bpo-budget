import { useState, useMemo } from 'react';
import { useApi } from '../hooks/useApi';
import { formatCurrency, formatMonth } from '../lib/constants';

export default function CoveragePlanner() {
  const [year, setYear] = useState(new Date().getFullYear().toString());
  const { data } = useApi(`/coverage?year=${year}`, [year]);
  const [agentsOff, setAgentsOff] = useState({});
  const [globalTierId, setGlobalTierId] = useState(null);
  const [showExport, setShowExport] = useState(false);
  const [exportMonth, setExportMonth] = useState('');
  const [copied, setCopied] = useState(false);

  const holidays = data?.holidays || [];
  const siriusTiers = data?.sirius?.rate_tiers || [];
  const defaultTier = siriusTiers.find(t => t.role_name === 'Agent') || siriusTiers[0];

  // Set global tier to Agent on first load
  const activeTierId = globalTierId ?? defaultTier?.id;
  const activeRate = siriusTiers.find(t => t.id === activeTierId)?.hourly_rate || defaultTier?.hourly_rate || 10.95;
  const activeTierName = siriusTiers.find(t => t.id === activeTierId)?.role_name || 'Agent';

  const byMonth = useMemo(() => {
    const groups = {};
    for (const h of holidays) {
      if (!groups[h.month]) groups[h.month] = [];
      groups[h.month].push(h);
    }
    return groups;
  }, [holidays]);

  const getAgentsOff = (h) => agentsOff[h.id] ?? '';

  const calcCoverage = (h) => {
    const off = parseInt(getAgentsOff(h)) || 0;
    const hours = off * 8;
    const otMult = data?.sirius?.ot_multiplier || 1.0;
    const cost = hours * activeRate * otMult;
    return { off, hours, cost };
  };

  const monthTotals = useMemo(() => {
    const totals = {};
    for (const [month, hols] of Object.entries(byMonth)) {
      let totalHours = 0, totalCost = 0;
      for (const h of hols) {
        const c = calcCoverage(h);
        totalHours += c.hours;
        totalCost += c.cost;
      }
      totals[month] = { totalHours, totalCost, holidayCount: hols.length };
    }
    return totals;
  }, [byMonth, agentsOff, activeTierId, activeRate]);

  const grandTotal = useMemo(() => {
    let hours = 0, cost = 0;
    for (const t of Object.values(monthTotals)) {
      hours += t.totalHours;
      cost += t.totalCost;
    }
    return { hours, cost };
  }, [monthTotals]);

  const generateOTRequest = (month) => {
    const hols = byMonth[month] || [];
    const lines = [];
    lines.push(`OT Coverage Request — ${formatMonth(month)}`);
    lines.push(`Vendor: Sirius`);
    lines.push(`Reason: Crescendo holiday coverage`);
    lines.push(`Rate: ${activeTierName} @ ${formatCurrency(activeRate)}/hr (${data?.sirius?.ot_multiplier || 1.0}x OT)`);
    lines.push('');

    let totalHours = 0, totalCost = 0;
    for (const h of hols) {
      const c = calcCoverage(h);
      if (c.off === 0) continue;
      totalHours += c.hours;
      totalCost += c.cost;
      lines.push(`${h.holiday_date}  ${h.holiday_name} (${h.country || '—'})  —  ${c.off} agents, ${c.hours}h  =  ${formatCurrency(c.cost)}`);
    }

    if (totalHours === 0) {
      lines.push('(No agents assigned yet — fill in "Agents Off" on the Coverage page)');
    }

    lines.push('');
    lines.push(`Total: ${totalHours}h  |  ${formatCurrency(totalCost)}`);
    return lines.join('\n');
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Holiday Coverage Planner</h1>
          <p className="text-sm text-neutral-500 mt-1">Plan Sirius OT to cover Crescendo holidays</p>
        </div>
        <select value={year} onChange={e => setYear(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-3 gap-3 mb-3">
        <SummaryCard label="HOLIDAYS" value={holidays.length} />
        <SummaryCard label="COVERAGE HOURS" value={`${grandTotal.hours}h`} />
        <SummaryCard label="SIRIUS OT COST" value={formatCurrency(grandTotal.cost)} highlight />
      </div>

      {/* Rate Tier Selector */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-5 flex items-center gap-3">
        <span className="text-xs font-semibold text-blue-700 uppercase whitespace-nowrap">Sirius Rate:</span>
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
        <span className="text-xs text-blue-500 ml-auto">OT at {data?.sirius?.ot_multiplier || 1.0}x</span>
      </div>

      {/* Month sections */}
      {Object.entries(byMonth).map(([month, hols]) => {
        const mt = monthTotals[month] || {};
        return (
          <div key={month} className="mb-5">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-bold text-neutral-800">{formatMonth(month)}</h2>
                <span className="text-xs text-neutral-400">{hols.length} holidays</span>
              </div>
              <div className="flex items-center gap-3">
                {mt.totalCost > 0 && (
                  <span className="text-sm font-semibold bg-neutral-100 px-3 py-1 rounded-lg">
                    {mt.totalHours}h &middot; {formatCurrency(mt.totalCost)}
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
                    <th>Holiday</th>
                    <th>Country</th>
                    <th className="text-center">Agents Off</th>
                    <th className="text-center">Hours</th>
                    <th className="text-right">OT Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {hols.map(h => {
                    const c = calcCoverage(h);
                    const shortDate = h.holiday_date.substring(5); // MM-DD
                    return (
                      <tr key={h.id}>
                        <td>
                          <div className="font-medium">{h.holiday_name}</div>
                          <div className="text-xs text-neutral-400">{h.holiday_date}</div>
                        </td>
                        <td>
                          {h.country && <span className={`text-xs px-2 py-0.5 rounded ${
                            h.country === 'Philippines' ? 'bg-blue-50 text-blue-700' :
                            h.country === 'South Africa' ? 'bg-green-50 text-green-700' :
                            'bg-amber-50 text-amber-700'
                          }`}>{h.country}</span>}
                        </td>
                        <td className="text-center">
                          <input type="number" min="0"
                            value={getAgentsOff(h)}
                            onChange={e => setAgentsOff({...agentsOff, [h.id]: e.target.value})}
                            className="w-14 border rounded px-2 py-1 text-sm text-center"
                            placeholder="0" />
                        </td>
                        <td className="text-center text-neutral-500">{c.hours > 0 ? `${c.hours}h` : '—'}</td>
                        <td className="text-right font-medium">{c.cost > 0 ? formatCurrency(c.cost) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
                {mt.totalCost > 0 && (
                  <tfoot>
                    <tr className="font-bold border-t-2">
                      <td colSpan={3} className="text-right">Month Total:</td>
                      <td className="text-center">{mt.totalHours}h</td>
                      <td className="text-right">{formatCurrency(mt.totalCost)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        );
      })}

      {holidays.length === 0 && (
        <div className="text-center py-16 text-neutral-400">
          No Crescendo holidays found for {year}. Add holidays on the Holidays page first.
        </div>
      )}

      {/* Grand Total Bar */}
      {grandTotal.cost > 0 && (
        <div className="bg-neutral-900 text-white rounded-xl p-5 mt-2 flex items-center justify-between">
          <div>
            <div className="text-xs text-neutral-400 uppercase">Annual Sirius OT Coverage</div>
            <div className="text-2xl font-bold mt-0.5">{formatCurrency(grandTotal.cost)}</div>
          </div>
          <div className="text-right">
            <div className="text-xs text-neutral-400 uppercase">Total Hours</div>
            <div className="text-xl font-bold mt-0.5">{grandTotal.hours}h</div>
          </div>
        </div>
      )}

      {/* Export Modal */}
      {showExport && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowExport(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-xl max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">OT Request — {formatMonth(exportMonth)}</h2>
              <button onClick={() => copyToClipboard(generateOTRequest(exportMonth))}
                className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">
                {copied ? 'Copied!' : 'Copy to Clipboard'}
              </button>
            </div>
            <pre className="bg-neutral-50 border rounded-lg p-4 text-sm font-mono whitespace-pre-wrap leading-relaxed">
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

function SummaryCard({ label, value, highlight }) {
  return (
    <div className={`rounded-xl border p-3 ${highlight ? 'bg-fi-yellow border-fi-yellow' : 'bg-white border-neutral-200'}`}>
      <div className={`text-xs font-semibold uppercase ${highlight ? 'text-black/60' : 'text-neutral-500'}`}>{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-black' : 'text-neutral-900'}`}>{value}</div>
    </div>
  );
}
