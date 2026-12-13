import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, ShieldAlert, X } from 'lucide-react';
import {
  PaymentMethod,
  RefundLineItem,
  SaleRecord,
  WorkerRole,
} from '../types/pos';
import { formatCurrency } from '../utils/format';
import { getSaleNetTotal } from '../utils/posStoreHelpers';
import { PinModal } from './PinModal';

interface VoidRefundModalProps {
  isOpen: boolean;
  sale: SaleRecord | null;
  currency: string;
  requester: { id: string; name: string; role: WorkerRole };
  onVerifyPin: (
    pin: string,
    requesterId: string,
    requesterRole?: WorkerRole
  ) =>
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string }
    | Promise<
        | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
        | { ok: false; error: string }
      >;
  onApproveNow: (payload: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    approvedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onSendForApproval: (payload: {
    type: 'void' | 'refund';
    saleId: string;
    receiptNumber: string;
    branchId: string;
    branchName: string;
    reason: string;
    note?: string;
    refundMethod: PaymentMethod;
    items: RefundLineItem[];
    amount: number;
  }) => void;
  onClose: () => void;
}

const VOID_REASONS = [
  'Customer changed mind',
  'Damaged or expired item',
  'Wrong item rung up',
  'Duplicate receipt',
  'Price error',
  'Other',
];

export const VoidRefundModal: React.FC<VoidRefundModalProps> = ({
  isOpen,
  sale,
  currency,
  requester,
  onVerifyPin,
  onApproveNow,
  onSendForApproval,
  onClose,
}) => {
  const [actionType, setActionType] = useState<'refund' | 'void'>('refund');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('Cash');
  const [reason, setReason] = useState(VOID_REASONS[0]);
  const [note, setNote] = useState('');
  const [qtyByIdx, setQtyByIdx] = useState<Record<number, number>>({});
  const [error, setError] = useState('');
  const [showPinPrompt, setShowPinPrompt] = useState(false);

  const itemAvailability = useMemo(() => {
    if (!sale) return [];
    const alreadyRefunded = new Map<string, number>();
    for (const rf of sale.refunds ?? []) {
      for (const ri of rf.items) {
        const key = ri.productId ?? `name:${ri.name}`;
        alreadyRefunded.set(key, (alreadyRefunded.get(key) ?? 0) + ri.quantity);
      }
    }
    return sale.items.map((item, idx) => {
      const key = item.productId ?? `name:${item.name}`;
      const refundedSoFar = alreadyRefunded.get(key) ?? 0;
      const maxReturnable = Math.max(0, item.quantity - refundedSoFar);
      return { idx, item, maxReturnable };
    });
  }, [sale]);

  useEffect(() => {
    if (!isOpen || !sale) return;
    setActionType('refund');
    setRefundMethod(
      sale.paymentMethod === 'Credit' ? 'Cash' : sale.paymentMethod
    );
    setReason(VOID_REASONS[0]);
    setNote('');
    setError('');
    setShowPinPrompt(false);
    const initial: Record<number, number> = {};
    itemAvailability.forEach((row) => {
      initial[row.idx] = 0;
    });
    setQtyByIdx(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sale?.id]);

  if (!isOpen || !sale) return null;

  const netRemaining = getSaleNetTotal(sale);

  const selectedRefundItems: RefundLineItem[] =
    actionType === 'void'
      ? itemAvailability
          .filter((r) => r.maxReturnable > 0)
          .map((r) => ({
            productId: r.item.productId,
            name: r.item.name,
            unitPrice: r.item.unitPrice,
            quantity: r.maxReturnable,
            subtotal: r.item.unitPrice * r.maxReturnable,
            isUnlisted: r.item.isUnlisted,
          }))
      : itemAvailability
          .filter((r) => (qtyByIdx[r.idx] ?? 0) > 0)
          .map((r) => {
            const qty = Math.min(r.maxReturnable, qtyByIdx[r.idx] ?? 0);
            return {
              productId: r.item.productId,
              name: r.item.name,
              unitPrice: r.item.unitPrice,
              quantity: qty,
              subtotal: r.item.unitPrice * qty,
              isUnlisted: r.item.isUnlisted,
            };
          });

  const targetAmount =
    actionType === 'void'
      ? netRemaining
      : selectedRefundItems.reduce((sum, i) => sum + i.subtotal, 0);

  const validateSelection = (): boolean => {
    if (sale.status === 'Voided' || netRemaining <= 0) {
      setError('This sale has already been voided.');
      return false;
    }
    if (selectedRefundItems.length === 0 || targetAmount <= 0) {
      setError('Select at least one item quantity to refund.');
      return false;
    }
    setError('');
    return true;
  };

  const handleOpenPinApproval = () => {
    if (!validateSelection()) return;
    setShowPinPrompt(true);
  };

  const handleQueueApproval = () => {
    if (!validateSelection()) return;
    onSendForApproval({
      type: actionType,
      saleId: sale.id,
      receiptNumber: sale.receiptNumber,
      branchId: sale.branchId,
      branchName: sale.branchName,
      reason,
      note: note.trim() || undefined,
      refundMethod,
      items: selectedRefundItems,
      amount: targetAmount,
    });
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="void-refund-title"
      >
        <div className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
          <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
            <div>
              <h2
                id="void-refund-title"
                className="text-base font-semibold text-white flex items-center gap-2"
              >
                <ShieldAlert className="h-4 w-4 text-[#FF9F0A]" />
                Void or Refund · {sale.receiptNumber}
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Always requires Manager or Assistant Manager PIN authorization
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close void or refund dialog"
              className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setActionType('refund');
                  setError('');
                }}
                className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  actionType === 'refund'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                Item Refund
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionType('void');
                  setError('');
                }}
                className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  actionType === 'void'
                    ? 'bg-[#FF453A]/20 text-[#FF453A]'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                Void Entire Sale
              </button>
            </div>

            {actionType === 'refund' ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#A1A1A6]">
                  Select Items &amp; Quantities to Return
                </p>
                <div className="rounded-2xl border border-white/[0.08] bg-black/40 divide-y divide-white/[0.06]">
                  {itemAvailability.map(({ idx, item, maxReturnable }) => {
                    const selected = qtyByIdx[idx] ?? 0;
                    return (
                      <div
                        key={`${item.name}-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-white truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-[#86868B] tabular-nums">
                            {formatCurrency(item.unitPrice, currency)} each ·{' '}
                            {maxReturnable} returnable
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={selected <= 0}
                            onClick={() =>
                              setQtyByIdx((prev) => ({
                                ...prev,
                                [idx]: Math.max(0, (prev[idx] ?? 0) - 1),
                              }))
                            }
                            aria-label={`Decrease refund quantity for ${item.name}`}
                            className="h-8 w-8 rounded-lg bg-white/[0.08] flex items-center justify-center text-white disabled:opacity-30"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono text-xs font-semibold text-white tabular-nums">
                            {selected}
                          </span>
                          <button
                            type="button"
                            disabled={selected >= maxReturnable}
                            onClick={() =>
                              setQtyByIdx((prev) => ({
                                ...prev,
                                [idx]: Math.min(
                                  maxReturnable,
                                  (prev[idx] ?? 0) + 1
                                ),
                              }))
                            }
                            aria-label={`Increase refund quantity for ${item.name}`}
                            className="h-8 w-8 rounded-lg bg-white/[0.08] flex items-center justify-center text-white disabled:opacity-30"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 p-4 text-xs space-y-1">
                <p className="font-semibold text-[#FF453A]">
                  Full Sale Void ({formatCurrency(netRemaining, currency)})
                </p>
                <p className="text-[#A1A1A6]">
                  All remaining items on {sale.receiptNumber} will be returned
                  to branch stock and excluded from revenue.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="void-reason-select"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Reason
                </label>
                <select
                  id="void-reason-select"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
                >
                  {VOID_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="refund-method-select"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Refund Via
                </label>
                <select
                  id="refund-method-select"
                  value={refundMethod}
                  onChange={(e) =>
                    setRefundMethod(e.target.value as PaymentMethod)
                  }
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
                >
                  <option value="Cash">Cash</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Card">Card</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="void-note-input"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Note (Optional)
              </label>
              <input
                id="void-note-input"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Damaged packaging reported at counter"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-black/40 px-4 py-3 flex items-center justify-between">
              <span className="text-xs text-[#86868B]">
                {actionType === 'void' ? 'Total Void Amount' : 'Refund Total'}
              </span>
              <span className="font-mono text-base font-semibold text-white tabular-nums">
                {formatCurrency(targetAmount, currency)}
              </span>
            </div>

            {error && (
              <p className="text-xs font-medium text-[#FF453A]">{error}</p>
            )}
          </div>

          <div className="px-5 sm:px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 shrink-0">
            {requester.role === 'Cashier' && (
              <button
                type="button"
                onClick={handleQueueApproval}
                className="min-h-[42px] rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                Send for Approval
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenPinApproval}
              className="min-h-[42px] rounded-xl bg-[#FF453A] hover:bg-[#FF453A]/90 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              Approve with Manager PIN
            </button>
          </div>
        </div>
      </div>

      <PinModal
        isOpen={showPinPrompt}
        title="Manager Authorization"
        subtitle={`Enter Manager or Assistant Manager PIN to approve ${actionType}`}
        onValidatePin={async (pin) => {
          const res = await onVerifyPin(pin, requester.id, requester.role);
          if (!res.ok) {
            return { ok: false, error: res.error };
          }
          onApproveNow({
            saleId: sale.id,
            type: actionType,
            items: selectedRefundItems,
            method: refundMethod,
            reason,
            note: note.trim() || undefined,
            approvedBy: res.approver,
          });
          setShowPinPrompt(false);
          onClose();
          return { ok: true };
        }}
        onClose={() => setShowPinPrompt(false)}
      />
    </>
  );
};
