import { NavLink } from 'react-router-dom';

const navItems = [
  { to: '/', label: 'Dashboard', icon: '\u{1F4CA}' },
  { to: '/vendors', label: 'Vendors', icon: '\u{1F3E2}' },
  { to: '/forecast', label: 'Forecast', icon: '\u{1F4C8}' },
  { to: '/invoices', label: 'Invoices', icon: '\u{1F4C4}' },
  { to: '/holidays', label: 'Holidays & OT', icon: '\u{1F5D3}' },
  { to: '/settings', label: 'Settings', icon: '\u2699\uFE0F' },
];

export default function Layout({ children }) {
  return (
    <div className="min-h-screen bg-neutral-100 flex">
      <aside className="w-64 bg-black flex flex-col fixed h-full">
        <div className="p-5 border-b border-neutral-800">
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold text-white tracking-tight" style={{ fontFamily: 'MessinaSans, -apple-system, system-ui, sans-serif' }}>fi</span>
            <span className="text-sm font-semibold text-neutral-400">BPO Budget</span>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-fi-yellow text-black'
                    : 'text-neutral-300 hover:bg-neutral-800 hover:text-white'
                }`
              }
            >
              <span>{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="p-4 border-t border-neutral-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-neutral-700 text-fi-yellow flex items-center justify-center text-sm font-bold">
              G
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-white truncate">Gwyn</div>
              <div className="text-xs text-neutral-500">Admin</div>
            </div>
          </div>
        </div>
      </aside>

      <main className="flex-1 ml-64 p-8 min-w-0 overflow-hidden">
        {children}
      </main>
    </div>
  );
}
