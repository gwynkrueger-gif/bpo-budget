import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi, apiPost, apiDelete } from '../hooks/useApi';
import { formatCurrency, formatMonth, INVOICE_STATUSES } from '../lib/constants';

export default function Invoices() {
  const navigate = useNavigate();
  const { data: vendors } = useApi('/vendors');
  const [filters, setFilters] = useState({ vendor_id: '', month: '', status: '' });
  const queryStr = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&');
  const { data: invoices, refetch } = useApi(`/invoices${queryStr ? `?${queryStr}` : ''}`, [queryStr]);

  const [showUpload, setShowUpload] = useState(false);
  const [uploadForm, setUploadForm] = useState({ vendor_id: '', month: '', file: null, filename: '' });
  const [uploading, setUploading] = useState(false);

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      setUploadForm(f => ({ ...f, file: evt.target.result, filename: file.name }));
    };
    reader.readAsDataURL(file);
  };

  const upload = async () => {
    if (!uploadForm.vendor_id || !uploadForm.month || !uploadForm.file) return;
    setUploading(true);
    try {
      const result = await apiPost('/invoices', {
        vendor_id: parseInt(uploadForm.vendor_id),
        month: uploadForm.month,
        filename: uploadForm.filename,
        file_data: uploadForm.file,
        total_amount: null,
        notes: null,
      });
      setShowUpload(false);
      setUploadForm({ vendor_id: '', month: '', file: null, filename: '' });
      refetch();
      // Navigate to detail to parse
      if (result.id) navigate(`/invoices/${result.id}`);
    } finally {
      setUploading(false);
    }
  };

  const remove = async (id) => {
    if (!confirm('Delete this invoice?')) return;
    await apiDelete(`/invoices/${id}`);
    refetch();
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">Invoices</h1>
        <button onClick={() => setShowUpload(true)} className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold">
          + Upload Invoice
        </button>
      </div>

      {/* Filters */}
      <div className="flex gap-3 mb-4">
        <select value={filters.vendor_id} onChange={e => setFilters({...filters, vendor_id: e.target.value})} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All Vendors</option>
          {(vendors || []).map(v => <option key={v.id} value={v.id}>{v.short_name || v.name}</option>)}
        </select>
        <input type="month" value={filters.month} onChange={e => setFilters({...filters, month: e.target.value})} className="border rounded-lg px-3 py-2 text-sm" />
        <select value={filters.status} onChange={e => setFilters({...filters, status: e.target.value})} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All Statuses</option>
          {Object.entries(INVOICE_STATUSES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>

      {/* Invoice List */}
      <div className="bg-white rounded-xl border border-neutral-200">
        <table className="w-full budget-table">
          <thead>
            <tr>
              <th>Vendor</th>
              <th>Month</th>
              <th>Filename</th>
              <th>Total</th>
              <th>Status</th>
              <th>Uploaded</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(invoices || []).map(inv => {
              const st = INVOICE_STATUSES[inv.status] || INVOICE_STATUSES.pending;
              return (
                <tr key={inv.id} className="hover:bg-neutral-50 cursor-pointer" onClick={() => navigate(`/invoices/${inv.id}`)}>
                  <td className="font-medium">{inv.vendor_short_name || inv.vendor_name}</td>
                  <td>{formatMonth(inv.month)}</td>
                  <td className="text-sm text-neutral-600">{inv.filename}</td>
                  <td>{inv.total_amount != null ? formatCurrency(inv.total_amount) : '—'}</td>
                  <td><span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${st.color}`}>{st.label}</span></td>
                  <td className="text-xs text-neutral-400">{inv.upload_date?.substring(0, 10)}</td>
                  <td className="flex gap-2">
                    <a href={`/api/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer"
                      onClick={e => e.stopPropagation()} className="text-xs text-blue-600 hover:underline">View PDF</a>
                    <button onClick={(e) => { e.stopPropagation(); remove(inv.id); }} className="text-xs text-red-500 hover:underline">Delete</button>
                  </td>
                </tr>
              );
            })}
            {(!invoices || invoices.length === 0) && (
              <tr><td colSpan={7} className="text-center text-neutral-400 py-8">No invoices found. Upload one to get started.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Upload Modal */}
      {showUpload && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowUpload(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-md" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-4">Upload Invoice PDF</h2>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Vendor</label>
                <select value={uploadForm.vendor_id} onChange={e => setUploadForm({...uploadForm, vendor_id: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="">Select vendor...</option>
                  {(vendors || []).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Billing Month</label>
                <input type="month" value={uploadForm.month} onChange={e => setUploadForm({...uploadForm, month: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">PDF File</label>
                <input type="file" accept=".pdf" onChange={handleFile} className="w-full text-sm" />
              </div>
              {uploadForm.filename && <p className="text-sm text-neutral-500">Selected: {uploadForm.filename}</p>}
            </div>

            <div className="flex justify-end gap-3 mt-4">
              <button onClick={() => setShowUpload(false)} className="px-4 py-2 text-sm text-neutral-600">Cancel</button>
              <button onClick={upload} disabled={!uploadForm.vendor_id || !uploadForm.month || !uploadForm.file || uploading}
                className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50">
                {uploading ? 'Uploading...' : 'Upload & Parse'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
