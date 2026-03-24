import { useState } from 'react';
import { useApi, apiPost, apiPut, apiDelete } from '../hooks/useApi';
import { formatCurrency } from '../lib/constants';

const HOURS_PER_MONTH = 173.33; // 40 hrs/week × 4.333 weeks
const CRESCENDO_DIVISOR = 159;

const defaultVendor = {
  name: '', short_name: '', billing_model: 'monthly', monthly_rate_per_head: '', worked_hour_divisor: 159,
  holiday_multiplier: 2.0, ot_multiplier: 1.5, afterhours_multiplier: 1.5,
  afterhours_exempt_countries: '[]', pto_days_per_year: 10, sick_days_per_year: 3,
  currency: 'USD', notes: '',
};

const defaultTier = { role_name: '', hourly_rate: '', headcount: 0 };

function hourlyToMonthly(hourly) {
  return hourly * HOURS_PER_MONTH;
}

function monthlyToHourly(monthly, divisor = CRESCENDO_DIVISOR) {
  return monthly / divisor;
}

export default function Vendors() {
  const { data: vendors, refetch } = useApi('/vendors');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(defaultVendor);
  const [showForm, setShowForm] = useState(false);
  const [tiers, setTiers] = useState([]);
  const [newTier, setNewTier] = useState(defaultTier);

  const openNew = () => { setForm(defaultVendor); setEditing(null); setTiers([]); setNewTier(defaultTier); setShowForm(true); };
  const openEdit = (v) => {
    setForm({ ...v, monthly_rate_per_head: v.monthly_rate_per_head || '', billing_model: v.billing_model || 'monthly' });
    setEditing(v.id);
    setTiers(v.rate_tiers || []);
    setNewTier(defaultTier);
    setShowForm(true);
  };

  const save = async () => {
    const body = { ...form, monthly_rate_per_head: form.monthly_rate_per_head ? parseFloat(form.monthly_rate_per_head) : null };
    delete body.rate_tiers;
    if (editing) await apiPut(`/vendors/${editing}`, body);
    else {
      const res = await apiPost('/vendors', body);
      if (res?.id) {
        for (const t of tiers) {
          await apiPost(`/vendors/${res.id}/rate-tiers`, t);
        }
      }
    }
    setShowForm(false);
    refetch();
  };

  const addTier = async () => {
    if (!newTier.role_name || !newTier.hourly_rate) return;
    const tier = { ...newTier, hourly_rate: parseFloat(newTier.hourly_rate), sort_order: tiers.length + 1 };
    if (editing) {
      const res = await apiPost(`/vendors/${editing}/rate-tiers`, tier);
      setTiers([...tiers, { ...tier, id: res.id }]);
    } else {
      setTiers([...tiers, tier]);
    }
    setNewTier(defaultTier);
  };

  const removeTier = async (tier, idx) => {
    if (tier.id) await apiDelete(`/rate-tiers/${tier.id}`);
    setTiers(tiers.filter((_, i) => i !== idx));
  };

  const remove = async (id) => {
    if (!confirm('Deactivate this vendor?')) return;
    await apiDelete(`/vendors/${id}`);
    refetch();
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">Vendors</h1>
        <button onClick={openNew} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">
          + Add Vendor
        </button>
      </div>

      {/* Vendor Cards */}
      <div className="grid grid-cols-1 gap-6">
        {(vendors || []).map(v => {
          const isHourly = v.billing_model === 'hourly';
          const hasTiers = v.rate_tiers && v.rate_tiers.length > 0;
          return (
            <div key={v.id} className="bg-white rounded-xl p-5 border border-neutral-200">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h3 className="font-bold text-lg text-neutral-900">{v.name}</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    {v.short_name && <span className="text-sm text-neutral-500">{v.short_name}</span>}
                    <span className={`text-xs px-1.5 py-0.5 rounded ${isHourly ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>
                      {isHourly ? 'Hourly' : 'Monthly'}
                    </span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => openEdit(v)} className="text-xs text-blue-600 hover:underline">Edit</button>
                  <button onClick={() => remove(v.id)} className="text-xs text-red-500 hover:underline">Remove</button>
                </div>
              </div>

              {/* Rate Tiers Table - shown for ALL vendors */}
              {hasTiers && (
                <div className="mb-4">
                  <div className="text-xs font-semibold text-neutral-500 uppercase mb-2">Roles & Rates</div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200">
                        <th className="text-left py-2 text-xs font-semibold text-neutral-500">Role</th>
                        <th className="text-right py-2 text-xs font-semibold text-neutral-500">Hourly Rate</th>
                        <th className="text-right py-2 text-xs font-semibold text-neutral-500">Monthly (40hr/wk)</th>
                        {isHourly && <th className="text-right py-2 text-xs font-semibold text-neutral-500">+ 3.5% Fee</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {v.rate_tiers.map(t => {
                        const hourly = t.hourly_rate;
                        const monthly = isHourly
                          ? hourlyToMonthly(hourly)
                          : null;
                        // For Crescendo, compute from known monthly rates
                        const crescendoMonthly = !isHourly ? hourly * (v.worked_hour_divisor || CRESCENDO_DIVISOR) : null;
                        const displayMonthly = isHourly ? monthly : crescendoMonthly;
                        const billed = isHourly ? hourly * 1.035 : null;
                        return (
                          <tr key={t.id} className="border-b border-neutral-50">
                            <td className="py-2 text-neutral-700">{t.role_name}</td>
                            <td className="py-2 text-right font-medium">
                              {formatCurrency(hourly)}/hr
                            </td>
                            <td className="py-2 text-right text-neutral-600">
                              {formatCurrency(displayMonthly)}/mo
                            </td>
                            {isHourly && (
                              <td className="py-2 text-right text-neutral-400">
                                {formatCurrency(billed)}/hr
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Contract Terms */}
              <div className="border-t pt-3">
                <div className="text-xs font-semibold text-neutral-500 uppercase mb-2">Contract Terms</div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div>
                    <span className="text-neutral-500">OT:</span>
                    <span className="ml-1 font-medium">{v.ot_multiplier}x {v.ot_multiplier === 1 ? '(regular rate)' : ''}</span>
                  </div>
                  <div>
                    <span className="text-neutral-500">Holiday:</span>
                    <span className="ml-1 font-medium">{v.holiday_multiplier === 0 ? 'None' : `${v.holiday_multiplier}x`}</span>
                  </div>
                  <div>
                    <span className="text-neutral-500">After-hours:</span>
                    <span className="ml-1 font-medium">{v.afterhours_multiplier}x</span>
                  </div>
                  {!isHourly && (
                    <>
                      <div>
                        <span className="text-neutral-500">WHR Divisor:</span>
                        <span className="ml-1 font-medium">{v.worked_hour_divisor}</span>
                      </div>
                      <div>
                        <span className="text-neutral-500">PTO:</span>
                        <span className="ml-1 font-medium">{v.pto_days_per_year} days/yr</span>
                      </div>
                      <div>
                        <span className="text-neutral-500">Sick:</span>
                        <span className="ml-1 font-medium">{v.sick_days_per_year} days/yr</span>
                      </div>
                    </>
                  )}
                  {isHourly && (
                    <div>
                      <span className="text-neutral-500">Fee:</span>
                      <span className="ml-1 font-medium">3.5%</span>
                    </div>
                  )}
                </div>
              </div>

              {v.notes && <p className="text-xs text-neutral-400 mt-3 border-t pt-2">{v.notes}</p>}
            </div>
          );
        })}
      </div>

      {/* Form Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowForm(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-4">{editing ? 'Edit Vendor' : 'Add Vendor'}</h2>

            <div className="space-y-3">
              <Field label="Name" value={form.name} onChange={v => setForm({...form, name: v})} />
              <Field label="Short Name" value={form.short_name} onChange={v => setForm({...form, short_name: v})} />

              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Billing Model</label>
                <div className="flex gap-2">
                  {['monthly', 'hourly'].map(m => (
                    <button key={m} onClick={() => setForm({...form, billing_model: m})}
                      className={`px-3 py-1.5 rounded-lg text-sm font-medium border ${form.billing_model === m ? 'bg-fi-yellow text-black border-fi-yellow' : 'bg-white text-neutral-600 border-neutral-300'}`}>
                      {m === 'monthly' ? 'Monthly per Head' : 'Hourly Rate Tiers'}
                    </button>
                  ))}
                </div>
              </div>

              {form.billing_model === 'monthly' && (
                <Field label="Worked Hour Divisor" value={form.worked_hour_divisor} onChange={v => setForm({...form, worked_hour_divisor: parseFloat(v) || 159})} type="number" />
              )}

              {/* Rate Tiers - available for both models */}
              <div className="border rounded-lg p-3 bg-neutral-50">
                <div className="text-xs font-medium text-neutral-600 mb-2">Rate Tiers / Roles</div>
                {tiers.map((t, i) => (
                  <div key={i} className="flex items-center gap-2 mb-1.5 text-sm">
                    <span className="flex-1">{t.role_name}</span>
                    <span className="font-medium">${t.hourly_rate}/hr</span>
                    <button onClick={() => removeTier(t, i)} className="text-red-400 hover:text-red-600 text-xs">x</button>
                  </div>
                ))}
                <div className="flex gap-2 mt-2">
                  <input placeholder="Role name" value={newTier.role_name} onChange={e => setNewTier({...newTier, role_name: e.target.value})}
                    className="flex-1 border rounded px-2 py-1 text-sm" />
                  <input placeholder="$/hr" type="number" step="0.01" value={newTier.hourly_rate} onChange={e => setNewTier({...newTier, hourly_rate: e.target.value})}
                    className="w-20 border rounded px-2 py-1 text-sm" />
                  <button onClick={addTier} className="bg-fi-yellow text-black px-2 py-1 rounded text-sm font-medium">+</button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <Field label="Holiday Mult." value={form.holiday_multiplier} onChange={v => setForm({...form, holiday_multiplier: parseFloat(v) || 0})} type="number" step="0.1" />
                <Field label="OT Mult." value={form.ot_multiplier} onChange={v => setForm({...form, ot_multiplier: parseFloat(v) || 1.0})} type="number" step="0.1" />
                <Field label="After-hrs Mult." value={form.afterhours_multiplier} onChange={v => setForm({...form, afterhours_multiplier: parseFloat(v) || 1.0})} type="number" step="0.1" />
              </div>

              {form.billing_model === 'monthly' && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="PTO Days/Year" value={form.pto_days_per_year} onChange={v => setForm({...form, pto_days_per_year: parseInt(v) || 10})} type="number" />
                  <Field label="Sick Days/Year" value={form.sick_days_per_year} onChange={v => setForm({...form, sick_days_per_year: parseInt(v) || 3})} type="number" />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Notes</label>
                <textarea value={form.notes || ''} onChange={e => setForm({...form, notes: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" rows={2} />
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-4">
              <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-neutral-600 hover:text-neutral-800">Cancel</button>
              <button onClick={save} disabled={!form.name} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50">
                {editing ? 'Save Changes' : 'Add Vendor'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, value, onChange, type = 'text', step }) {
  return (
    <div>
      <label className="block text-xs font-medium text-neutral-600 mb-1">{label}</label>
      <input type={type} step={step} value={value || ''} onChange={e => onChange(e.target.value)}
        className="w-full border rounded-lg px-3 py-2 text-sm" />
    </div>
  );
}
