import { useState } from 'react';
import { useApi, apiPost, apiDelete } from '../hooks/useApi';
import { ROLES } from '../lib/constants';

export default function Settings() {
  const { data: users, refetch } = useApi('/users');
  const [form, setForm] = useState({ name: '', email: '', role: 'viewer' });
  const [showForm, setShowForm] = useState(false);

  const addUser = async () => {
    if (!form.name || !form.email) return;
    await apiPost('/users', form);
    setForm({ name: '', email: '', role: 'viewer' });
    setShowForm(false);
    refetch();
  };

  const removeUser = async (id) => {
    if (!confirm('Remove this user?')) return;
    await apiDelete(`/users/${id}`);
    refetch();
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">Settings</h1>
      </div>

      <div className="bg-white rounded-xl border border-neutral-200 p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-neutral-700">User Management</h3>
          <button onClick={() => setShowForm(!showForm)} className="text-sm text-blue-600 hover:underline">
            + Add User
          </button>
        </div>

        {showForm && (
          <div className="flex gap-3 mb-4 p-3 bg-neutral-50 rounded-lg">
            <input type="text" placeholder="Name" value={form.name} onChange={e => setForm({...form, name: e.target.value})}
              className="border rounded-lg px-3 py-2 text-sm flex-1" />
            <input type="email" placeholder="Email" value={form.email} onChange={e => setForm({...form, email: e.target.value})}
              className="border rounded-lg px-3 py-2 text-sm flex-1" />
            <select value={form.role} onChange={e => setForm({...form, role: e.target.value})} className="border rounded-lg px-3 py-2 text-sm">
              {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button onClick={addUser} disabled={!form.name || !form.email}
              className="bg-fi-yellow hover:bg-fi-yellow-hover text-black px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50">
              Add
            </button>
          </div>
        )}

        <table className="w-full budget-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(users || []).map(u => (
              <tr key={u.id}>
                <td className="font-medium">{u.name}</td>
                <td className="text-neutral-600">{u.email}</td>
                <td><span className="text-xs bg-neutral-100 px-2 py-0.5 rounded">{ROLES[u.role] || u.role}</span></td>
                <td><button onClick={() => removeUser(u.id)} className="text-xs text-red-500 hover:underline">Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
