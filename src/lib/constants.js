export const ROLES = {
  admin: 'Admin',
  viewer: 'Viewer',
};

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const INVOICE_STATUSES = {
  pending: { label: 'Pending', color: 'bg-yellow-100 text-yellow-800' },
  reviewed: { label: 'Reviewed', color: 'bg-blue-100 text-blue-800' },
  approved: { label: 'Approved', color: 'bg-green-100 text-green-800' },
  disputed: { label: 'Disputed', color: 'bg-red-100 text-red-800' },
};

export const HOLIDAY_TYPES = {
  national: 'National Holiday',
  company: 'Company Holiday',
  regional: 'Regional Holiday',
};

export const LINE_ITEM_TYPES = {
  service: 'Service',
  overtime: 'Overtime',
  holiday: 'Holiday',
  adjustment: 'Adjustment',
  other: 'Other',
};

export function formatCurrency(amount, currency = 'USD') {
  if (amount == null) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

export function formatMonth(monthStr) {
  if (!monthStr) return '';
  const [year, month] = monthStr.split('-');
  return `${MONTHS[parseInt(month, 10) - 1]} ${year}`;
}

export function monthKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getMonthsForYear(year) {
  return Array.from({ length: 12 }, (_, i) =>
    `${year}-${String(i + 1).padStart(2, '0')}`
  );
}
