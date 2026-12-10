import { SaleRecord } from '../types/pos';
import { formatDayDate } from './format';
import { getSaleNetTotal } from './posStoreHelpers';

export interface TimelineSaleEntry {
  sale: SaleRecord;
  scopeKey?: string;
  storeLabel?: string;
}

export interface SalesDayGroup<T extends TimelineSaleEntry> {
  dayKey: string;
  dayDiff: number;
  title: string;
  subtitle: string;
  items: T[];
  totalAmount: number;
  receiptCount: number;
}

export interface SalesPeriodDayCollection<T extends TimelineSaleEntry> {
  id: 'last-week' | 'last-month';
  title: string;
  subtitle: string;
  days: SalesDayGroup<T>[];
  totalAmount: number;
  receiptCount: number;
}

export interface SalesMonthGroup<T extends TimelineSaleEntry> {
  monthKey: string;
  year: number;
  monthIndex: number;
  monthLabel: string;
  fullLabel: string;
  days: SalesDayGroup<T>[];
  totalAmount: number;
  receiptCount: number;
}

export interface SalesYearGroup<T extends TimelineSaleEntry> {
  year: number;
  label: string;
  subtitle: string;
  months: SalesMonthGroup<T>[];
  totalAmount: number;
  receiptCount: number;
}

export interface SalesTimelineResult<T extends TimelineSaleEntry> {
  recentDays: SalesDayGroup<T>[];
  olderTotalCount: number;
  lastWeek: SalesPeriodDayCollection<T> | null;
  lastMonth: SalesPeriodDayCollection<T> | null;
  years: SalesYearGroup<T>[];
}

function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCalendarDayDiff(saleDate: Date, now: Date): number {
  const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startSale = new Date(
    saleDate.getFullYear(),
    saleDate.getMonth(),
    saleDate.getDate()
  );
  return Math.round((startNow.getTime() - startSale.getTime()) / 86400000);
}

function buildDayGroupsFromEntries<T extends TimelineSaleEntry>(
  entries: Array<{ entry: T; date: Date; dayKey: string; dayDiff: number }>
): SalesDayGroup<T>[] {
  const map = new Map<
    string,
    {
      dayKey: string;
      dayDiff: number;
      date: Date;
      items: T[];
      totalAmount: number;
    }
  >();

  for (const row of entries) {
    const netAmount = getSaleNetTotal(row.entry.sale);
    const existing = map.get(row.dayKey);
    if (existing) {
      existing.items.push(row.entry);
      existing.totalAmount += netAmount;
    } else {
      map.set(row.dayKey, {
        dayKey: row.dayKey,
        dayDiff: row.dayDiff,
        date: row.date,
        items: [row.entry],
        totalAmount: netAmount,
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
    .map((group) => {
      const formatted = formatDayDate(group.date);
      let title = formatted;
      let subtitle = '';
      if (group.dayDiff <= 0) {
        title = 'Today';
        subtitle = formatted;
      } else if (group.dayDiff === 1) {
        title = 'Yesterday';
        subtitle = formatted;
      } else if (group.dayDiff === 2) {
        title = formatted;
        subtitle = '2 days ago';
      } else if (group.dayDiff === 3) {
        title = formatted;
        subtitle = '3 days ago';
      } else {
        title = formatted;
        subtitle = `${group.items.length} ${
          group.items.length === 1 ? 'receipt' : 'receipts'
        }`;
      }

      return {
        dayKey: group.dayKey,
        dayDiff: group.dayDiff,
        title,
        subtitle,
        items: group.items,
        totalAmount: group.totalAmount,
        receiptCount: group.items.length,
      };
    });
}

export function buildSalesTimeline<T extends TimelineSaleEntry>(
  items: T[],
  now: Date = new Date()
): SalesTimelineResult<T> {
  // Sort strictly newest-first by exact timestamp, tie-breaking by receiptNumber
  const sorted = [...items].sort((a, b) => {
    const tA = new Date(a.sale.createdAt).getTime();
    const tB = new Date(b.sale.createdAt).getTime();
    const safeA = Number.isFinite(tA) ? tA : 0;
    const safeB = Number.isFinite(tB) ? tB : 0;
    if (safeB !== safeA) return safeB - safeA;
    return b.sale.receiptNumber.localeCompare(a.sale.receiptNumber);
  });

  const recentRows: Array<{
    entry: T;
    date: Date;
    dayKey: string;
    dayDiff: number;
  }> = [];
  const olderRows: Array<{
    entry: T;
    date: Date;
    dayKey: string;
    dayDiff: number;
  }> = [];

  for (const entry of sorted) {
    const d = new Date(entry.sale.createdAt);
    const validDate = Number.isNaN(d.getTime()) ? now : d;
    const dayDiff = getCalendarDayDiff(validDate, now);
    const row = {
      entry,
      date: validDate,
      dayKey: getLocalDayKey(validDate),
      dayDiff,
    };
    if (dayDiff <= 3) {
      recentRows.push(row);
    } else {
      olderRows.push(row);
    }
  }

  const recentDays = buildDayGroupsFromEntries(recentRows);

  // Last Week shortcut: 4 to 13 days back (older than recent 3-day window, up to 2 weeks ago)
  const lastWeekRows = olderRows.filter(
    (r) => r.dayDiff >= 4 && r.dayDiff <= 13
  );
  let lastWeek: SalesPeriodDayCollection<T> | null = null;
  if (lastWeekRows.length > 0) {
    const lwDays = buildDayGroupsFromEntries(lastWeekRows);
    const newestDate = lastWeekRows[0].date;
    const oldestDate = lastWeekRows[lastWeekRows.length - 1].date;
    const spanLabel =
      lwDays.length === 1
        ? formatDayDate(newestDate)
        : `${oldestDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })} – ${newestDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}`;
    lastWeek = {
      id: 'last-week',
      title: 'Last Week',
      subtitle: spanLabel,
      days: lwDays,
      totalAmount: lastWeekRows.reduce(
        (sum, r) => sum + r.entry.sale.totalAmount,
        0
      ),
      receiptCount: lastWeekRows.length,
    };
  }

  // Last Month shortcut: previous calendar month (among items older than 3 days)
  const prevMonthAnchor = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthYear = prevMonthAnchor.getFullYear();
  const prevMonthIdx = prevMonthAnchor.getMonth();
  const lastMonthRows = olderRows.filter(
    (r) =>
      r.date.getFullYear() === prevMonthYear && r.date.getMonth() === prevMonthIdx
  );
  let lastMonth: SalesPeriodDayCollection<T> | null = null;
  if (lastMonthRows.length > 0) {
    const lmDays = buildDayGroupsFromEntries(lastMonthRows);
    const lmLabel = prevMonthAnchor.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
    lastMonth = {
      id: 'last-month',
      title: 'Last Month',
      subtitle: lmLabel,
      days: lmDays,
      totalAmount: lastMonthRows.reduce(
        (sum, r) => sum + r.entry.sale.totalAmount,
        0
      ),
      receiptCount: lastMonthRows.length,
    };
  }

  // Google Photos-style Year -> Month -> Day -> Receipts hierarchy for ALL sales older than 3 days
  const yearMap = new Map<
    number,
    Array<{ entry: T; date: Date; dayKey: string; dayDiff: number }>
  >();
  for (const row of olderRows) {
    const y = row.date.getFullYear();
    const arr = yearMap.get(y);
    if (arr) {
      arr.push(row);
    } else {
      yearMap.set(y, [row]);
    }
  }

  const currentYear = now.getFullYear();
  const years: SalesYearGroup<T>[] = Array.from(yearMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, yRows]) => {
      const monthMap = new Map<
        number,
        Array<{ entry: T; date: Date; dayKey: string; dayDiff: number }>
      >();
      for (const row of yRows) {
        const m = row.date.getMonth();
        const arr = monthMap.get(m);
        if (arr) {
          arr.push(row);
        } else {
          monthMap.set(m, [row]);
        }
      }

      const months: SalesMonthGroup<T>[] = Array.from(monthMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([monthIndex, mRows]) => {
          const anchor = new Date(year, monthIndex, 1);
          const monthLabel = anchor.toLocaleDateString('en-US', {
            month: 'long',
          });
          const fullLabel = anchor.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          });
          const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
          const days = buildDayGroupsFromEntries(mRows);
          return {
            monthKey,
            year,
            monthIndex,
            monthLabel,
            fullLabel,
            days,
            totalAmount: mRows.reduce(
              (sum, r) => sum + r.entry.sale.totalAmount,
              0
            ),
            receiptCount: mRows.length,
          };
        });

      const isLastYear = year === currentYear - 1;
      const isThisYear = year === currentYear;
      return {
        year,
        label: isLastYear ? `${year} · Last Year` : String(year),
        subtitle: isThisYear
          ? 'Earlier this year'
          : `${months.length} ${months.length === 1 ? 'month' : 'months'}`,
        months,
        totalAmount: yRows.reduce(
          (sum, r) => sum + r.entry.sale.totalAmount,
          0
        ),
        receiptCount: yRows.length,
      };
    });

  return {
    recentDays,
    olderTotalCount: olderRows.length,
    lastWeek,
    lastMonth,
    years,
  };
}
