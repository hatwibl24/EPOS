export function formatCurrency(amount: number, currency: string = 'UGX'): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${currency} ${safe.toLocaleString('en-US')}`;
}

export function sanitizeCurrencyDigits(raw: string): string {
  return raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

export function formatCurrencyDigits(digits: string): string {
  const cleaned = sanitizeCurrencyDigits(digits);
  if (!cleaned) return '';
  const num = Number.parseInt(cleaned, 10);
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('en-US');
}

export function parseCurrencyInput(raw: string): number {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function formatTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDayDate(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDayDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function calculateMarginPercent(costPrice: number, sellingPrice: number): number {
  if (sellingPrice <= 0) return 0;
  return ((sellingPrice - costPrice) / sellingPrice) * 100;
}

export function isSameDay(isoA: string, dateB: Date = new Date()): boolean {
  const d = new Date(isoA);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === dateB.getFullYear() &&
    d.getMonth() === dateB.getMonth() &&
    d.getDate() === dateB.getDate()
  );
}

export type DateRangeFilter = 'today' | 'week' | 'month';

export function isWithinDateRange(
  isoString: string,
  range: DateRangeFilter,
  now: Date = new Date()
): boolean {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return false;
  if (range === 'today') {
    return isSameDay(isoString, now);
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === 'week') {
    const dayOfWeek = (startOfToday.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const weekStart = new Date(startOfToday);
    weekStart.setDate(startOfToday.getDate() - dayOfWeek);
    return d.getTime() >= weekStart.getTime();
  }
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return d.getTime() >= monthStart.getTime();
}
