import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './components/Dashboard';
import Vendors from './components/Vendors';
import Forecast from './components/Forecast';
import Invoices from './components/Invoices';
import InvoiceDetail from './components/InvoiceDetail';
import Holidays from './components/Holidays';
import Settings from './components/Settings';
export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/vendors" element={<Vendors />} />
        <Route path="/forecast" element={<Forecast />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/holidays" element={<Holidays />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </Layout>
  );
}
