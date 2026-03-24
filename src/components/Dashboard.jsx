import { useState } from 'react';
import { useApi } from '../hooks/useApi';
import { formatCurrency, formatMonth } from '../lib/constants';
import { calculateVariance } from '../lib/calculations';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line, ReferenceLine, Cell } from 'recharts';

export default function Dashboard() {
  const [year, setYear] = useState(new Date().getFullYear().toString());
  const { data: dashboard, loading: dashLoading } = useApi(`/budget/dashboard?year=${year}`, [year]);
  const { data: summary, loading: sumLoading } = useApi(`/budget/summary?year=${year}`, [year]);

  if (dashLoading || sumLoading) return <div className="text-neutral-500 text-sm">Loading...</div>;

  const d = dashboard || { total_budget: 0, total_spent: 0, variance: 0, vendor_count: 0, holiday_cost: 0, vendor_breakdown: [], monthly_data: [] };
  const varInfo = calculateVariance(d.total_budget, d.total_spent);

  // Build chart data from monthly_data (per vendor per month)
  const monthlyMap = {};
  (d.monthly_data || []).forEach(row => {
    if (!monthlyMap[row.month]) monthlyMap[row.month] = { month: formatMonth(row.month), budget: 0, actual: 0 };
    monthlyMap[row.month].budget += row.budget || 0;
    monthlyMap[row.month].actual += row.actual || 0;
  });
  const chartData = Object.values(monthlyMap);

  // Stacked vendor chart data
  const vendorChartMap = {};
  (d.monthly_data || []).forEach(row => {
    const mon = formatMonth(row.month);
    if (!vendorChartMap[mon]) vendorChartMap[mon] = { month: mon };
    vendorChartMap[mon][`${row.vendor}_budget`] = (vendorChartMap[mon][`${row.vendor}_budget`] || 0) + (row.budget || 0);
    vendorChartMap[mon][`${row.vendor}_actual`] = (vendorChartMap[mon][`${row.vendor}_actual`] || 0) + (row.actual || 0);
  });
  const vendorChartData = Object.values(vendorChartMap);
  const vendorNames = [...new Set((d.monthly_data || []).map(r => r.vendor))];

  // Monthly over/under: positive = under budget (good), negative = over budget (bad)
  const varianceData = chartData.filter(d => d.actual > 0).map(d => ({
    month: d.month,
    variance: d.budget - d.actual,
  }));

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">BPO Budget Dashboard</h1>
        <select value={year} onChange={e => setYear(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
        <Card label="Annual Budget" value={formatCurrency(d.total_budget)} />
        <Card label="Actual YTD" value={formatCurrency(d.total_spent)} />
        <Card
          label="YTD Variance"
          value={`${d.variance >= 0 ? '+' : ''}${formatCurrency(d.variance)}`}
          subtitle={d.total_budget > 0 ? `${((d.variance / d.total_budget) * 100).toFixed(1)}%` : ''}
          color={varInfo.status === 'over' ? 'text-red-600' : varInfo.status === 'under' ? 'text-green-600' : 'text-neutral-900'}
        />
        <Card label="Holiday OT Costs" value={formatCurrency(d.holiday_cost)} />
        <Card label="Vendors" value={d.vendor_count} />
      </div>

      {/* Vendor Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        {(d.vendor_breakdown || []).map(v => {
          const vi = calculateVariance(v.total_budget, v.total_spent);
          const pctSpent = v.total_budget > 0 ? (v.total_spent / v.total_budget * 100) : 0;
          return (
            <div key={v.id} className="bg-white rounded-xl p-5 border border-neutral-200">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-lg">{v.short_name || v.name}</h3>
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  vi.status === 'over' ? 'bg-red-100 text-red-800' : vi.status === 'under' ? 'bg-green-100 text-green-800' : 'bg-neutral-100 text-neutral-600'
                }`}>
                  {vi.status === 'over' ? 'Over Budget' : vi.status === 'under' ? 'Under Budget' : 'On Track'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm mb-3">
                <div>
                  <div className="text-neutral-500 text-xs">Budget</div>
                  <div className="font-semibold">{formatCurrency(v.total_budget)}</div>
                </div>
                <div>
                  <div className="text-neutral-500 text-xs">Actual</div>
                  <div className="font-semibold">{formatCurrency(v.total_spent)}</div>
                </div>
                <div>
                  <div className="text-neutral-500 text-xs">Variance</div>
                  <div className={`font-semibold ${vi.status === 'over' ? 'text-red-600' : vi.status === 'under' ? 'text-green-600' : ''}`}>
                    {vi.amount >= 0 ? '+' : ''}{formatCurrency(vi.amount)}
                  </div>
                </div>
              </div>
              {/* Progress bar */}
              <div className="w-full bg-neutral-100 rounded-full h-2">
                <div
                  className={`h-2 rounded-full ${pctSpent > 100 ? 'bg-red-500' : 'bg-fi-yellow'}`}
                  style={{ width: `${Math.min(pctSpent, 100)}%` }}
                />
              </div>
              <div className="text-xs text-neutral-400 mt-1">{pctSpent.toFixed(1)}% of annual budget spent</div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
        <div className="bg-white rounded-xl p-5 border border-neutral-200">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4">Monthly Budget vs Actual</h3>
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={v => `$${(v/1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatCurrency(v)} />
                <Legend />
                <Bar dataKey="budget" fill="#d4d4d4" name="Budget" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual" fill="#FFFA01" name="Actual" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-neutral-400 text-sm py-12 text-center">No data for {year}.</p>
          )}
        </div>

        <div className="bg-white rounded-xl p-5 border border-neutral-200">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4">Monthly Over / Under Budget</h3>
          <div className="flex gap-4 text-xs text-neutral-400 mb-2">
            <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded bg-green-500" /> Under budget</span>
            <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded bg-red-500" /> Over budget</span>
          </div>
          {varianceData.length > 0 ? (
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={varianceData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={v => `$${(v/1000).toFixed(1)}k`} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => [formatCurrency(v), v >= 0 ? 'Under Budget' : 'Over Budget']} />
                <ReferenceLine y={0} stroke="#a3a3a3" />
                <Bar dataKey="variance" radius={[4, 4, 4, 4]} name="Variance">
                  {varianceData.map((entry, i) => (
                    <Cell key={i} fill={entry.variance >= 0 ? '#22c55e' : '#ef4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-neutral-400 text-sm py-12 text-center">Variance data appears once invoices are uploaded.</p>
          )}
        </div>
      </div>

      {/* Monthly Detail Table */}
      <div className="bg-white rounded-xl p-5 border border-neutral-200">
        <h3 className="text-sm font-semibold text-neutral-700 mb-4">Monthly Breakdown by Vendor</h3>
        <div className="overflow-x-auto">
          <table className="w-full budget-table text-sm">
            <thead>
              <tr>
                <th>Month</th>
                <th>Vendor</th>
                <th className="text-right">Headcount</th>
                <th className="text-right">Budget</th>
                <th className="text-right">Actual</th>
                <th className="text-right">Variance</th>
              </tr>
            </thead>
            <tbody>
              {(summary || []).map((row, i) => {
                const variance = row.total_budget - row.actual_total;
                return (
                  <tr key={i} className="border-t border-neutral-100">
                    <td>{formatMonth(row.month)}</td>
                    <td className="font-medium">{row.short_name || row.vendor_name}</td>
                    <td className="text-right">{row.planned_headcount}</td>
                    <td className="text-right">{formatCurrency(row.total_budget)}</td>
                    <td className="text-right">{row.actual_total > 0 ? formatCurrency(row.actual_total) : <span className="text-neutral-300">-</span>}</td>
                    <td className={`text-right font-medium ${row.actual_total > 0 ? (variance >= 0 ? 'text-green-600' : 'text-red-600') : 'text-neutral-300'}`}>
                      {row.actual_total > 0 ? `${variance >= 0 ? '+' : ''}${formatCurrency(variance)}` : '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Card({ label, value, subtitle, color = 'text-neutral-900' }) {
  return (
    <div className="bg-white rounded-xl p-4 border border-neutral-200">
      <div className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">{label}</div>
      <div className={`text-xl font-bold ${color}`}>{value}</div>
      {subtitle && <div className="text-xs text-neutral-400 mt-0.5">{subtitle}</div>}
    </div>
  );
}
