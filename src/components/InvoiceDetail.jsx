import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useApi, apiPost, apiPut } from '../hooks/useApi';
import { formatCurrency, formatMonth, INVOICE_STATUSES, LINE_ITEM_TYPES } from '../lib/constants';
import { calculateVariance } from '../lib/calculations';

export default function InvoiceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: invoice, loading, refetch } = useApi(`/invoices/${id}`);
  const [lineItems, setLineItems] = useState([]);
  const [rawText, setRawText] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [showRawText, setShowRawText] = useState(false);

  useEffect(() => {
    if (invoice?.line_items?.length > 0) {
      setLineItems(invoice.line_items);
    }
  }, [invoice]);

  const parseInvoice = async () => {
    setParsing(true);
    try {
      const res = await fetch(`/api/invoices/${id}/parse`, { method: 'POST' });
      const data = await res.json();
      if (data.rawText) setRawText(data.rawText);
      if (data.parsedLines?.length > 0) setLineItems(data.parsedLines);
      if (data.parsedTotal && !invoice.total_amount) {
        await apiPut(`/invoices/${id}`, { total_amount: data.parsedTotal });
        refetch();
      }
    } catch (e) {
      console.error('Parse failed:', e);
    } finally {
      setParsing(false);
    }
  };

  const saveLineItems = async () => {
    await apiPost(`/invoices/${id}/line-items`, { line_items: lineItems });
    refetch();
  };

  const updateStatus = async (status) => {
    await apiPut(`/invoices/${id}`, { status });
    refetch();
  };

  const updateLineItem = (index, field, value) => {
    const updated = [...lineItems];
    updated[index] = { ...updated[index], [field]: value };
    setLineItems(updated);
  };

  const addLineItem = () => {
    setLineItems([...lineItems, { description: '', agent_count: null, regular_hours: null, ot_hours: null, holiday_hours: null, rate: null, amount: 0, line_type: 'service' }]);
  };

  const removeLineItem = (index) => {
    setLineItems(lineItems.filter((_, i) => i !== index));
  };

  if (loading) return <div className="text-neutral-500 text-sm">Loading...</div>;
  if (!invoice) return <div className="text-red-500">Invoice not found</div>;

  const variance = invoice.forecast
    ? calculateVariance(invoice.forecast.total_budget, invoice.total_amount)
    : null;
  const lineTotal = lineItems.reduce((sum, li) => sum + (parseFloat(li.amount) || 0), 0);

  return (
    <div>
      <button onClick={() => navigate('/invoices')} className="text-sm text-neutral-500 hover:text-neutral-700 mb-4">&larr; Back to Invoices</button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">{invoice.filename}</h1>
          <p className="text-neutral-500">{invoice.vendor_name} &middot; {formatMonth(invoice.month)}</p>
        </div>
        <div className="flex items-center gap-2">
          {Object.entries(INVOICE_STATUSES).map(([key, val]) => (
            <button key={key} onClick={() => updateStatus(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                invoice.status === key ? val.color + ' border-current' : 'border-neutral-200 text-neutral-500 hover:border-neutral-400'
              }`}>
              {val.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        <div className="bg-white rounded-xl p-4 border border-neutral-200">
          <div className="text-xs text-neutral-500 mb-1">Invoice Total</div>
          <div className="text-xl font-bold">{invoice.total_amount != null ? formatCurrency(invoice.total_amount) : '—'}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-neutral-200">
          <div className="text-xs text-neutral-500 mb-1">Forecast Budget</div>
          <div className="text-xl font-bold">{invoice.forecast ? formatCurrency(invoice.forecast.total_budget) : '—'}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-neutral-200">
          <div className="text-xs text-neutral-500 mb-1">Variance</div>
          <div className={`text-xl font-bold ${variance?.status === 'over' ? 'text-red-600' : variance?.status === 'under' ? 'text-green-600' : ''}`}>
            {variance ? `${formatCurrency(variance.amount)} (${variance.percentage.toFixed(1)}%)` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-neutral-200">
          <div className="text-xs text-neutral-500 mb-1">Line Items Total</div>
          <div className="text-xl font-bold">{formatCurrency(lineTotal)}</div>
        </div>
      </div>

      {/* Parse Button */}
      {lineItems.length === 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-6">
          <p className="text-sm text-blue-800 mb-2">This invoice hasn't been parsed yet.</p>
          <button onClick={parseInvoice} disabled={parsing}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
            {parsing ? 'Parsing...' : 'Parse PDF'}
          </button>
        </div>
      )}

      {/* Raw Text Toggle */}
      {rawText && (
        <div className="mb-4">
          <button onClick={() => setShowRawText(!showRawText)} className="text-sm text-blue-600 hover:underline">
            {showRawText ? 'Hide' : 'Show'} raw extracted text
          </button>
          {showRawText && (
            <pre className="mt-2 bg-neutral-50 border rounded-lg p-4 text-xs max-h-60 overflow-y-auto whitespace-pre-wrap">{rawText}</pre>
          )}
        </div>
      )}

      {/* Line Items Editor */}
      <div className="bg-white rounded-xl border border-neutral-200 p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-neutral-700">Line Items</h3>
          <div className="flex gap-2">
            <button onClick={addLineItem} className="text-sm text-blue-600 hover:underline">+ Add Row</button>
            <button onClick={saveLineItems} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-3 py-1.5 rounded-lg text-sm font-semibold">
              Save Line Items
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-neutral-500">
                <th className="text-left py-2 pr-2">Description</th>
                <th className="text-right py-2 px-2 w-16">Agents</th>
                <th className="text-right py-2 px-2 w-20">Reg Hrs</th>
                <th className="text-right py-2 px-2 w-20">OT Hrs</th>
                <th className="text-right py-2 px-2 w-20">Hol Hrs</th>
                <th className="text-right py-2 px-2 w-20">Rate</th>
                <th className="text-right py-2 px-2 w-24">Amount</th>
                <th className="text-center py-2 px-2 w-24">Type</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((li, i) => (
                <tr key={i} className="border-b border-neutral-100">
                  <td className="py-1 pr-2">
                    <input value={li.description || ''} onChange={e => updateLineItem(i, 'description', e.target.value)}
                      className="w-full border rounded px-2 py-1 text-sm" />
                  </td>
                  <td className="py-1 px-1"><input type="number" value={li.agent_count ?? ''} onChange={e => updateLineItem(i, 'agent_count', e.target.value ? parseInt(e.target.value) : null)} className="w-full border rounded px-2 py-1 text-sm text-right" /></td>
                  <td className="py-1 px-1"><input type="number" value={li.regular_hours ?? ''} onChange={e => updateLineItem(i, 'regular_hours', e.target.value ? parseFloat(e.target.value) : null)} className="w-full border rounded px-2 py-1 text-sm text-right" /></td>
                  <td className="py-1 px-1"><input type="number" value={li.ot_hours ?? ''} onChange={e => updateLineItem(i, 'ot_hours', e.target.value ? parseFloat(e.target.value) : null)} className="w-full border rounded px-2 py-1 text-sm text-right" /></td>
                  <td className="py-1 px-1"><input type="number" value={li.holiday_hours ?? ''} onChange={e => updateLineItem(i, 'holiday_hours', e.target.value ? parseFloat(e.target.value) : null)} className="w-full border rounded px-2 py-1 text-sm text-right" /></td>
                  <td className="py-1 px-1"><input type="number" value={li.rate ?? ''} onChange={e => updateLineItem(i, 'rate', e.target.value ? parseFloat(e.target.value) : null)} className="w-full border rounded px-2 py-1 text-sm text-right" /></td>
                  <td className="py-1 px-1"><input type="number" value={li.amount ?? ''} onChange={e => updateLineItem(i, 'amount', e.target.value ? parseFloat(e.target.value) : 0)} className="w-full border rounded px-2 py-1 text-sm text-right font-medium" /></td>
                  <td className="py-1 px-1">
                    <select value={li.line_type || 'service'} onChange={e => updateLineItem(i, 'line_type', e.target.value)} className="w-full border rounded px-1 py-1 text-xs">
                      {Object.entries(LINE_ITEM_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                  <td className="py-1"><button onClick={() => removeLineItem(i)} className="text-red-400 hover:text-red-600 text-xs">x</button></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-bold">
                <td colSpan={6} className="text-right py-2 pr-2">Total:</td>
                <td className="text-right py-2 px-2">{formatCurrency(lineTotal)}</td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>

        {lineItems.length === 0 && <p className="text-neutral-400 text-sm text-center py-4">No line items. Parse the PDF or add rows manually.</p>}
      </div>
    </div>
  );
}
