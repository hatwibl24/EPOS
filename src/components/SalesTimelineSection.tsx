import React, { useMemo, useState } from 'react';
import { ArrowLeft, Calendar, ChevronRight, Clock, FolderArchive } from 'lucide-react';
import { SaleRecord } from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  formatDayDate,
  formatTime,
} from '../utils/format';
import { buildSalesTimeline, SalesDayGroup } from '../utils/salesTimeline';
import { getSaleNetTotal } from '../utils/posStoreHelpers';

export interface SalesTimelineItem {
  sale: SaleRecord;
  scopeKey?: string;
  storeLabel?: string;
}

type ArchiveNav =
  | null
  | { kind: 'last-week'; dayKey?: string }
  | { kind: 'last-month'; dayKey?: string }
  | { kind: 'year'; year: number; monthKey?: string; dayKey?: string };

interface SalesTimelineSectionProps {
  items: SalesTimelineItem[];
  currency: string;
  showStoreColumn?: boolean;
  emptyMessage?: string;
  onSelectReceipt: (sale: SaleRecord) => void;
}

export const SalesTimelineSection: React.FC<SalesTimelineSectionProps> = ({
  items,
  currency,
  showStoreColumn = false,
  emptyMessage = 'No receipts match the selected filters',
  onSelectReceipt,
}) => {
  const [archiveNav, setArchiveNav] = useState<ArchiveNav>(null);

  const timeline = useMemo(() => buildSalesTimeline(items), [items]);

  const renderDayReceipts = (
    dayGroup: SalesDayGroup<SalesTimelineItem>,
    hideHeader = false
  ) => (
    <div key={dayGroup.dayKey} className="space-y-2.5 sm:space-y-3">
      {!hideHeader && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
          <div className="flex items-baseline gap-2 min-w-0">
            <h2 className="text-sm sm:text-base font-display font-semibold text-white">
              {dayGroup.title}
            </h2>
            {dayGroup.subtitle && (
              <span className="text-xs text-[#86868B]">{dayGroup.subtitle}</span>
            )}
          </div>
          <span className="text-xs text-[#86868B] tabular-nums shrink-0">
            {dayGroup.receiptCount}{' '}
            {dayGroup.receiptCount === 1 ? 'receipt' : 'receipts'}{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono font-medium text-white">
              {formatCurrency(dayGroup.totalAmount, currency)}
            </span>
          </span>
        </div>
      )}

      {/* Mobile 2-Column Receipt Cards */}
      <div className="md:hidden grid grid-cols-2 gap-2.5">
        {dayGroup.items.map(({ sale, storeLabel }) => {
          const totalQty = sale.items.reduce((sum, i) => sum + i.quantity, 0);
          const net = getSaleNetTotal(sale);
          const isVoided = sale.status === 'Voided';
          const isPartial = sale.status === 'Partially Refunded';
          const payLabel = sale.splitPayments?.length
            ? 'Split'
            : sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
            ? sale.mobileMoneyProvider.replace(' Money', '')
            : sale.paymentMethod;
          return (
            <button
              key={sale.id}
              type="button"
              onClick={() => onSelectReceipt(sale)}
              className="text-left rounded-xl border border-white/[0.08] bg-[#141416] p-3 hover:bg-[#1C1C1E] transition-colors flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] font-medium text-[#0A84FF] tabular-nums truncate">
                  {sale.receiptNumber}
                </span>
                <span className="text-[10px] text-[#86868B] tabular-nums shrink-0">
                  {formatTime(sale.createdAt)}
                </span>
              </div>

              <p className="text-[10px] text-[#86868B] tabular-nums truncate">
                {formatDayDate(sale.createdAt)}
              </p>

              <div className="flex items-center justify-between gap-1">
                <p
                  className={`font-mono text-sm font-semibold tabular-nums truncate ${
                    isVoided ? 'text-[#86868B] line-through' : 'text-white'
                  }`}
                >
                  {formatCurrency(net, currency)}
                </p>
                {(isVoided || isPartial) && (
                  <span
                    className={`rounded px-1 py-0.5 text-[9px] font-semibold shrink-0 ${
                      isVoided
                        ? 'bg-[#FF453A]/20 text-[#FF453A]'
                        : 'bg-[#FF9F0A]/20 text-[#FF9F0A]'
                    }`}
                  >
                    {isVoided ? 'VOID' : 'REFUND'}
                  </span>
                )}
              </div>

              <p className="text-[11px] text-[#A1A1A6] truncate">
                {totalQty} {totalQty === 1 ? 'item' : 'items'} ·{' '}
                {sale.items.map((i) => i.name).join(', ')}
              </p>

              <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/[0.06] text-[10px] text-[#86868B]">
                <span className="truncate">
                  {sale.workerName}
                  {showStoreColumn && storeLabel ? ` · ${storeLabel}` : ''}
                </span>
                <span className="shrink-0 text-[#F5F5F7]">{payLabel}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Desktop & Tablet Table */}
      <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                <th className="py-3.5 px-6">Receipt</th>
                <th className="py-3.5 px-3">Day, Date &amp; Time</th>
                {showStoreColumn && <th className="py-3.5 px-3">Store</th>}
                <th className="py-3.5 px-3">Cashier</th>
                <th className="py-3.5 px-3">Items</th>
                <th className="py-3.5 px-3">Payment</th>
                <th className="py-3.5 px-4 text-right">Total</th>
                <th className="py-3.5 px-6 text-right">
                  <span className="sr-only">View</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {dayGroup.items.map(({ sale, storeLabel }) => {
                const totalQty = sale.items.reduce(
                  (sum, i) => sum + i.quantity,
                  0
                );
                const net = getSaleNetTotal(sale);
                const isVoided = sale.status === 'Voided';
                const isPartial = sale.status === 'Partially Refunded';
                const payText = sale.splitPayments?.length
                  ? `Split (${sale.splitPayments.map((sp) => sp.method).join(' + ')})`
                  : sale.paymentMethod === 'Mobile Money' &&
                    sale.mobileMoneyProvider
                  ? `Mobile Money (${sale.mobileMoneyProvider})`
                  : sale.paymentMethod;
                return (
                  <tr
                    key={sale.id}
                    onClick={() => onSelectReceipt(sale)}
                    className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-6 font-mono text-xs font-medium text-white whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{sale.receiptNumber}</span>
                        {isVoided && (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF453A]/20 text-[#FF453A]">
                            VOIDED
                          </span>
                        )}
                        {isPartial && (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF9F0A]/20 text-[#FF9F0A]">
                            PARTIAL
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                      {formatDateTime(sale.createdAt)}
                    </td>
                    {showStoreColumn && (
                      <td className="py-3.5 px-3 text-[#F5F5F7] whitespace-nowrap">
                        {storeLabel ?? sale.branchName}
                      </td>
                    )}
                    <td className="py-3.5 px-3 text-[#A1A1A6] whitespace-nowrap">
                      {sale.workerName}
                    </td>
                    <td className="py-3.5 px-3 text-xs text-[#86868B] max-w-[200px] truncate">
                      {totalQty} {totalQty === 1 ? 'item' : 'items'} (
                      {sale.items.map((i) => i.name).join(', ')})
                    </td>
                    <td className="py-3.5 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                      {payText}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                        isVoided ? 'text-[#86868B] line-through' : 'text-white'
                      }`}
                    >
                      {formatCurrency(net, currency)}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectReceipt(sale);
                        }}
                        className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap"
                      >
                        View
                      </button>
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

  // Drilled-down Archive Views (Google Photos-style: Year -> Month -> Day -> Receipts by Time)
  if (archiveNav !== null) {
    if (archiveNav.kind === 'last-week' || archiveNav.kind === 'last-month') {
      const collection =
        archiveNav.kind === 'last-week' ? timeline.lastWeek : timeline.lastMonth;
      const selectedDay =
        archiveNav.dayKey && collection
          ? collection.days.find((d) => d.dayKey === archiveNav.dayKey)
          : undefined;

      return (
        <div className="space-y-4 sm:space-y-5">
          {/* Minimalist Breadcrumb */}
          <nav
            aria-label="Sales archive navigation"
            className="flex flex-wrap items-center gap-1.5 text-xs text-[#86868B]"
          >
            <button
              type="button"
              onClick={() => setArchiveNav(null)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1.5 text-white font-medium transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Days
            </button>
            <ChevronRight className="h-3.5 w-3.5 text-[#6E6E73]" />
            {selectedDay ? (
              <>
                <button
                  type="button"
                  onClick={() => setArchiveNav({ kind: archiveNav.kind })}
                  className="rounded-lg px-2 py-1 text-[#0A84FF] hover:bg-white/[0.06] font-medium transition-colors"
                >
                  {archiveNav.kind === 'last-week' ? 'Last Week' : 'Last Month'}
                </button>
                <ChevronRight className="h-3.5 w-3.5 text-[#6E6E73]" />
                <span className="text-white font-medium px-1">
                  {selectedDay.title}
                </span>
              </>
            ) : (
              <span className="text-white font-medium px-1">
                {archiveNav.kind === 'last-week' ? 'Last Week' : 'Last Month'}
              </span>
            )}
          </nav>

          {!collection ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center space-y-3">
              <p className="text-xs sm:text-sm text-[#86868B]">{emptyMessage}</p>
              <button
                type="button"
                onClick={() => setArchiveNav(null)}
                className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
              >
                ← Back to Timeline
              </button>
            </div>
          ) : selectedDay ? (
            renderDayReceipts(selectedDay)
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                <div>
                  <h2 className="text-base sm:text-lg font-display font-semibold text-white">
                    {collection.title}
                  </h2>
                  <p className="text-xs text-[#86868B]">{collection.subtitle}</p>
                </div>
                <span className="text-xs text-[#86868B] tabular-nums">
                  {collection.receiptCount}{' '}
                  {collection.receiptCount === 1 ? 'receipt' : 'receipts'}{' '}
                  <span aria-hidden="true">·</span>{' '}
                  <span className="font-mono font-medium text-white">
                    {formatCurrency(collection.totalAmount, currency)}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {collection.days.map((day) => (
                  <button
                    key={day.dayKey}
                    type="button"
                    onClick={() =>
                      setArchiveNav({ kind: archiveNav.kind, dayKey: day.dayKey })
                    }
                    className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {day.title}
                      </p>
                      <p className="text-xs text-[#86868B] mt-0.5 tabular-nums">
                        {day.receiptCount}{' '}
                        {day.receiptCount === 1 ? 'receipt' : 'receipts'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                        {formatCurrency(day.totalAmount, currency)}
                      </span>
                      <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    // Year -> Month -> Day -> Receipts by Time
    const selectedYearGroup = timeline.years.find(
      (y) => y.year === archiveNav.year
    );
    const selectedMonthGroup =
      archiveNav.monthKey && selectedYearGroup
        ? selectedYearGroup.months.find((m) => m.monthKey === archiveNav.monthKey)
        : undefined;
    const selectedDayGroup =
      archiveNav.dayKey && selectedMonthGroup
        ? selectedMonthGroup.days.find((d) => d.dayKey === archiveNav.dayKey)
        : undefined;

    return (
      <div className="space-y-4 sm:space-y-5">
        {/* Google Photos-style Breadcrumb */}
        <nav
          aria-label="Sales archive navigation"
          className="flex flex-wrap items-center gap-1.5 text-xs text-[#86868B]"
        >
          <button
            type="button"
            onClick={() => setArchiveNav(null)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1.5 text-white font-medium transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Days
          </button>
          <ChevronRight className="h-3.5 w-3.5 text-[#6E6E73]" />

          {selectedMonthGroup ? (
            <button
              type="button"
              onClick={() =>
                setArchiveNav({ kind: 'year', year: archiveNav.year })
              }
              className="rounded-lg px-2 py-1 text-[#0A84FF] hover:bg-white/[0.06] font-medium transition-colors"
            >
              {selectedYearGroup?.label ?? archiveNav.year}
            </button>
          ) : (
            <span className="text-white font-medium px-1">
              {selectedYearGroup?.label ?? archiveNav.year}
            </span>
          )}

          {selectedMonthGroup && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-[#6E6E73]" />
              {selectedDayGroup ? (
                <button
                  type="button"
                  onClick={() =>
                    setArchiveNav({
                      kind: 'year',
                      year: archiveNav.year,
                      monthKey: selectedMonthGroup.monthKey,
                    })
                  }
                  className="rounded-lg px-2 py-1 text-[#0A84FF] hover:bg-white/[0.06] font-medium transition-colors"
                >
                  {selectedMonthGroup.monthLabel}
                </button>
              ) : (
                <span className="text-white font-medium px-1">
                  {selectedMonthGroup.monthLabel}
                </span>
              )}
            </>
          )}

          {selectedDayGroup && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-[#6E6E73]" />
              <span className="text-white font-medium px-1">
                {selectedDayGroup.title}
              </span>
            </>
          )}
        </nav>

        {!selectedYearGroup ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center space-y-3">
            <p className="text-xs sm:text-sm text-[#86868B]">{emptyMessage}</p>
            <button
              type="button"
              onClick={() => setArchiveNav(null)}
              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
            >
              ← Back to Timeline
            </button>
          </div>
        ) : selectedDayGroup ? (
          renderDayReceipts(selectedDayGroup)
        ) : selectedMonthGroup ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
              <div>
                <h2 className="text-base sm:text-lg font-display font-semibold text-white">
                  {selectedMonthGroup.fullLabel}
                </h2>
                <p className="text-xs text-[#86868B]">
                  Select a day to view receipts by time
                </p>
              </div>
              <span className="text-xs text-[#86868B] tabular-nums">
                {selectedMonthGroup.receiptCount}{' '}
                {selectedMonthGroup.receiptCount === 1 ? 'receipt' : 'receipts'}{' '}
                <span aria-hidden="true">·</span>{' '}
                <span className="font-mono font-medium text-white">
                  {formatCurrency(selectedMonthGroup.totalAmount, currency)}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {selectedMonthGroup.days.map((day) => (
                <button
                  key={day.dayKey}
                  type="button"
                  onClick={() =>
                    setArchiveNav({
                      kind: 'year',
                      year: selectedYearGroup.year,
                      monthKey: selectedMonthGroup.monthKey,
                      dayKey: day.dayKey,
                    })
                  }
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {day.title}
                    </p>
                    <p className="text-xs text-[#86868B] mt-0.5 tabular-nums">
                      {day.receiptCount}{' '}
                      {day.receiptCount === 1 ? 'receipt' : 'receipts'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                      {formatCurrency(day.totalAmount, currency)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
              <div>
                <h2 className="text-base sm:text-lg font-display font-semibold text-white">
                  {selectedYearGroup.label}
                </h2>
                <p className="text-xs text-[#86868B]">
                  Select a month to view days
                </p>
              </div>
              <span className="text-xs text-[#86868B] tabular-nums">
                {selectedYearGroup.receiptCount}{' '}
                {selectedYearGroup.receiptCount === 1 ? 'receipt' : 'receipts'}{' '}
                <span aria-hidden="true">·</span>{' '}
                <span className="font-mono font-medium text-white">
                  {formatCurrency(selectedYearGroup.totalAmount, currency)}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {selectedYearGroup.months.map((month) => (
                <button
                  key={month.monthKey}
                  type="button"
                  onClick={() =>
                    setArchiveNav({
                      kind: 'year',
                      year: selectedYearGroup.year,
                      monthKey: month.monthKey,
                    })
                  }
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {month.monthLabel}
                    </p>
                    <p className="text-xs text-[#86868B] mt-0.5 tabular-nums">
                      {month.days.length}{' '}
                      {month.days.length === 1 ? 'day' : 'days'} ·{' '}
                      {month.receiptCount}{' '}
                      {month.receiptCount === 1 ? 'receipt' : 'receipts'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                      {formatCurrency(month.totalAmount, currency)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Root Timeline View: Current day & 3 days back displayed + Older periods in minimalist Google Photos-style groups
  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-12 px-4 text-center text-xs sm:text-sm text-[#86868B]">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {timeline.recentDays.length > 0 && (
        <div className="space-y-5">
          {timeline.recentDays.map((dayGroup) => renderDayReceipts(dayGroup))}
        </div>
      )}

      {timeline.olderTotalCount > 0 && (
        <section aria-label="Earlier sales history" className="space-y-3 pt-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <FolderArchive className="h-4 w-4 text-[#86868B]" />
              <h2 className="text-sm sm:text-base font-display font-semibold text-white">
                Earlier History
              </h2>
            </div>
            <span className="text-xs text-[#86868B] tabular-nums">
              {timeline.olderTotalCount}{' '}
              {timeline.olderTotalCount === 1 ? 'receipt' : 'receipts'} before
              last 3 days
            </span>
          </div>

          {(timeline.lastWeek || timeline.lastMonth) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {timeline.lastWeek && (
                <button
                  type="button"
                  onClick={() => setArchiveNav({ kind: 'last-week' })}
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Clock className="h-4 w-4 text-[#0A84FF] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {timeline.lastWeek.title}
                      </p>
                      <p className="text-xs text-[#86868B] truncate">
                        {timeline.lastWeek.subtitle} ·{' '}
                        {timeline.lastWeek.receiptCount}{' '}
                        {timeline.lastWeek.receiptCount === 1
                          ? 'receipt'
                          : 'receipts'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                      {formatCurrency(timeline.lastWeek.totalAmount, currency)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                  </div>
                </button>
              )}

              {timeline.lastMonth && (
                <button
                  type="button"
                  onClick={() => setArchiveNav({ kind: 'last-month' })}
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Calendar className="h-4 w-4 text-[#0A84FF] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {timeline.lastMonth.title}
                      </p>
                      <p className="text-xs text-[#86868B] truncate">
                        {timeline.lastMonth.subtitle} ·{' '}
                        {timeline.lastMonth.receiptCount}{' '}
                        {timeline.lastMonth.receiptCount === 1
                          ? 'receipt'
                          : 'receipts'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                      {formatCurrency(timeline.lastMonth.totalAmount, currency)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                  </div>
                </button>
              )}
            </div>
          )}

          {timeline.years.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {timeline.years.map((yearGroup) => (
                <button
                  key={yearGroup.year}
                  type="button"
                  onClick={() =>
                    setArchiveNav({ kind: 'year', year: yearGroup.year })
                  }
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] hover:bg-[#1C1C1E] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {yearGroup.label}
                    </p>
                    <p className="text-xs text-[#86868B] truncate">
                      {yearGroup.subtitle} · {yearGroup.receiptCount}{' '}
                      {yearGroup.receiptCount === 1 ? 'receipt' : 'receipts'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums">
                      {formatCurrency(yearGroup.totalAmount, currency)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
