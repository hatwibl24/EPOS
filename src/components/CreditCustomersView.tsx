import React, { useMemo, useState } from 'react';
import { Phone, Plus, Printer, Search, UserCheck, Wallet, X } from 'lucide-react';
import {
  CreditEntry,
  CreditRepayment,
  Customer,
} from '../types/pos';
import { formatCurrency, formatDateTime } from '../utils/format';

export const CustomerSelectorModal: React.FC<{
  isOpen: boolean;
  customers: Customer[];
  creditEntries: CreditEntry[];
  currency: string;
  onSelectCustomer: (customer: Customer) => void;
  onCreateCustomer: (payload: {
    name: string;
    phone: string;
    note?: string;
  }) => Customer;
  onClose: () => void;
}> = ({
  isOpen,
  customers,
  creditEntries,
  currency,
  onSelectCustomer,
  onCreateCustomer,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const balanceByCustomer = useMemo(() => {
    const map = new Map<string, number>();
    for (const ce of creditEntries) {
      map.set(ce.customerId, (map.get(ce.customerId) ?? 0) + ce.balance);
    }
    return map;
  }, [creditEntries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
    );
  }, [customers, search]);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter customer name.');
      return;
    }
    if (!phone.trim()) {
      setError('Enter customer phone number.');
      return;
    }
    const created = onCreateCustomer({
      name: name.trim(),
      phone: phone.trim(),
      note: note.trim() || undefined,
    });
    setName('');
    setPhone('');
    setNote('');
    setError('');
    setCreating(false);
    onSelectCustomer(created);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-selector-title"
    >
      <div className="w-full max-w-md max-h-[88dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
          <h2
            id="customer-selector-title"
            className="text-base font-semibold text-white flex items-center gap-2"
          >
            <UserCheck className="h-4 w-4 text-[#0A84FF]" />
            {creating ? 'New Credit Customer' : 'Select Customer'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer selector"
            className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {creating ? (
          <form onSubmit={handleCreate} className="p-5 space-y-3.5 overflow-y-auto">
            <div>
              <label
                htmlFor="new-cust-name"
                className="block text-xs font-medium text-[#A1A1A6] mb-1"
              >
                Full Name
              </label>
              <input
                id="new-cust-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Customer name"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
            <div>
              <label
                htmlFor="new-cust-phone"
                className="block text-xs font-medium text-[#A1A1A6] mb-1"
              >
                Phone Number
              </label>
              <input
                id="new-cust-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +256 772 123 456"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
            <div>
              <label
                htmlFor="new-cust-note"
                className="block text-xs font-medium text-[#A1A1A6] mb-1"
              >
                Note (Optional)
              </label>
              <input
                id="new-cust-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Shop next door"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
            {error && <p className="text-xs text-[#FF453A]">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
              >
                Back
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
              >
                Save &amp; Select
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col flex-1 min-h-0">
            <div className="p-4 border-b border-white/[0.06] flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="h-3.5 w-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name or phone..."
                  className="w-full rounded-xl bg-black/60 border border-white/[0.1] pl-8 pr-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-xl bg-[#0A84FF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
              {filtered.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#86868B]">
                  No matching customers. Tap New to add one.
                </div>
              ) : (
                filtered.map((cust) => {
                  const owed = balanceByCustomer.get(cust.id) ?? 0;
                  return (
                    <button
                      key={cust.id}
                      type="button"
                      onClick={() => {
                        onSelectCustomer(cust);
                        onClose();
                      }}
                      className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.05] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {cust.name}
                        </p>
                        <p className="text-xs text-[#86868B] flex items-center gap-1 mt-0.5">
                          <Phone className="h-3 w-3" />
                          {cust.phone}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            owed > 0 ? 'text-[#FF9F0A]' : 'text-[#30D158]'
                          }`}
                        >
                          {owed > 0
                            ? `Owes ${formatCurrency(owed, currency)}`
                            : 'Clear'}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const CreditLedgerPanel: React.FC<{
  branchName: string;
  customers: Customer[];
  creditEntries: CreditEntry[];
  creditRepayments: CreditRepayment[];
  currency: string;
  readOnly?: boolean;
  onAddCustomer?: (payload: {
    name: string;
    phone: string;
    note?: string;
  }) => Customer;
  onRecordRepayment?: (payload: {
    customerId: string;
    customerName: string;
    amount: number;
    method: 'Cash' | 'Mobile Money' | 'Card';
    mobileMoneyProvider?: string;
    note?: string;
  }) => CreditRepayment;
}> = ({
  branchName,
  customers,
  creditEntries,
  creditRepayments,
  currency,
  readOnly = false,
  onAddCustomer,
  onRecordRepayment,
}) => {
  const [search, setSearch] = useState('');
  const [repayTarget, setRepayTarget] = useState<{
    customer: Customer;
    balance: number;
  } | null>(null);
  const [repayAmtStr, setRepayAmtStr] = useState('');
  const [repayMethod, setRepayMethod] = useState<'Cash' | 'Mobile Money' | 'Card'>('Cash');
  const [repayProvider, setRepayProvider] = useState('MTN MoMo');
  const [repayNote, setRepayNote] = useState('');
  const [repayError, setRepayError] = useState('');
  const [lastRepaymentReceipt, setLastRepaymentReceipt] =
    useState<CreditRepayment | null>(null);

  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');

  const customerSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .map((cust) => {
        const entries = creditEntries.filter((e) => e.customerId === cust.id);
        const totalOwed = entries.reduce((sum, e) => sum + e.balance, 0);
        const repayments = creditRepayments.filter(
          (r) => r.customerId === cust.id
        );
        return { customer: cust, entries, totalOwed, repayments };
      })
      .filter((row) =>
        q
          ? row.customer.name.toLowerCase().includes(q) ||
            row.customer.phone.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => b.totalOwed - a.totalOwed);
  }, [customers, creditEntries, creditRepayments, search]);

  const totalOutstanding = customerSummaries.reduce(
    (sum, s) => sum + s.totalOwed,
    0
  );

  const handleConfirmRepay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget || !onRecordRepayment) return;
    const amt = Math.round(Number(repayAmtStr) || 0);
    if (amt <= 0) {
      setRepayError('Enter a valid amount.');
      return;
    }
    if (amt > repayTarget.balance) {
      setRepayError(
        `Amount cannot exceed balance of ${formatCurrency(
          repayTarget.balance,
          currency
        )}.`
      );
      return;
    }
    const receipt = onRecordRepayment({
      customerId: repayTarget.customer.id,
      customerName: repayTarget.customer.name,
      amount: amt,
      method: repayMethod,
      mobileMoneyProvider:
        repayMethod === 'Mobile Money' ? repayProvider : undefined,
      note: repayNote.trim() || undefined,
    });
    setRepayTarget(null);
    setRepayAmtStr('');
    setRepayNote('');
    setRepayError('');
    setLastRepaymentReceipt(receipt);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-[#86868B]">Total Branch Credit Owed</p>
          <p className="text-2xl font-display font-semibold text-[#FF9F0A] tabular-nums mt-0.5">
            {formatCurrency(totalOutstanding, currency)}
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="h-3.5 w-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search debtor..."
              className="w-full rounded-xl bg-[#111113] border border-white/[0.1] pl-8 pr-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
            />
          </div>
          {!readOnly && onAddCustomer && (
            <button
              type="button"
              onClick={() => setShowNewCustomer(true)}
              className="min-h-[36px] inline-flex items-center gap-1 rounded-xl bg-[#0A84FF] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Customer
            </button>
          )}
        </div>
      </div>

      {customerSummaries.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-8 text-center text-xs text-[#86868B]">
          No credit customers at {branchName} yet.
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] divide-y divide-white/[0.06]">
          {customerSummaries.map(
            ({ customer, entries, totalOwed, repayments }) => (
              <div
                key={customer.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      {customer.name}
                    </span>
                    <span className="text-xs text-[#86868B]">
                      {customer.phone}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#A1A1A6]">
                    {entries.length}{' '}
                    {entries.length === 1 ? 'credit sale' : 'credit sales'} ·{' '}
                    {repayments.length}{' '}
                    {repayments.length === 1 ? 'repayment' : 'repayments'}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3">
                  <div className="sm:text-right">
                    <p className="text-[11px] text-[#86868B]">Balance</p>
                    <p
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        totalOwed > 0 ? 'text-[#FF9F0A]' : 'text-[#30D158]'
                      }`}
                    >
                      {formatCurrency(totalOwed, currency)}
                    </p>
                  </div>
                  {!readOnly && onRecordRepayment && totalOwed > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRepayTarget({ customer, balance: totalOwed });
                        setRepayAmtStr(String(totalOwed));
                        setRepayMethod('Cash');
                        setRepayNote('');
                        setRepayError('');
                      }}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#30D158] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      Collect Payment
                    </button>
                  )}
                </div>
              </div>
            )
          )}
        </div>
      )}

      {showNewCustomer && onAddCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Add Customer</h3>
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="text-[#86868B] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newName.trim() || !newPhone.trim()) return;
                onAddCustomer({ name: newName.trim(), phone: newPhone.trim() });
                setNewName('');
                setNewPhone('');
                setShowNewCustomer(false);
              }}
              className="space-y-3"
            >
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Customer full name"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm text-white"
                required
              />
              <input
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Phone number"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm text-white"
                required
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewCustomer(false)}
                  className="px-3 py-2 text-xs text-[#A1A1A6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {repayTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Credit Repayment
                </h3>
                <p className="text-xs text-[#86868B] mt-0.5">
                  {repayTarget.customer.name} · Owes{' '}
                  {formatCurrency(repayTarget.balance, currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRepayTarget(null)}
                className="text-[#86868B] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmRepay} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs text-[#A1A1A6] mb-1">
                  Amount ({currency})
                </label>
                <input
                  type="number"
                  min={1}
                  max={repayTarget.balance}
                  value={repayAmtStr}
                  onChange={(e) => setRepayAmtStr(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-base font-mono text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs text-[#A1A1A6] mb-1">
                  Payment Method
                </label>
                <select
                  value={repayMethod}
                  onChange={(e) =>
                    setRepayMethod(
                      e.target.value as 'Cash' | 'Mobile Money' | 'Card'
                    )
                  }
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3 py-2 text-xs text-white"
                >
                  <option value="Cash">Cash (adds to drawer)</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Card">Card</option>
                </select>
              </div>
              {repayMethod === 'Mobile Money' && (
                <select
                  value={repayProvider}
                  onChange={(e) => setRepayProvider(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3 py-2 text-xs text-white"
                >
                  <option value="MTN MoMo">MTN MoMo</option>
                  <option value="Airtel Money">Airtel Money</option>
                </select>
              )}
              <input
                type="text"
                value={repayNote}
                onChange={(e) => setRepayNote(e.target.value)}
                placeholder="Note (optional)"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs text-white"
              />
              {repayError && (
                <p className="text-xs text-[#FF453A]">{repayError}</p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRepayTarget(null)}
                  className="px-3 py-2 text-xs text-[#A1A1A6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#30D158] px-4 py-2 text-xs font-semibold text-white"
                >
                  Confirm Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {lastRepaymentReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] p-5 space-y-4">
            <div className="bg-white text-black rounded-2xl p-4 font-mono text-xs space-y-2">
              <p className="font-bold text-center uppercase">{branchName}</p>
              <p className="text-center text-[11px] text-neutral-600">
                CREDIT PAYMENT RECEIPT ·{' '}
                {creditRepayments.find((r) => r.id === lastRepaymentReceipt.id)?.receiptNumber ??
                  lastRepaymentReceipt.receiptNumber}
              </p>
              <div className="border-t border-dashed border-neutral-300 pt-2 space-y-1">
                <div className="flex justify-between">
                  <span>Customer</span>
                  <span className="font-semibold">
                    {lastRepaymentReceipt.customerName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Amount Paid</span>
                  <span className="font-bold">
                    {formatCurrency(lastRepaymentReceipt.amount, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Method</span>
                  <span>
                    {lastRepaymentReceipt.mobileMoneyProvider ??
                      lastRepaymentReceipt.method}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Collected By</span>
                  <span>{lastRepaymentReceipt.collectedByName}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date</span>
                  <span>{formatDateTime(lastRepaymentReceipt.createdAt)}</span>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] text-xs font-medium text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => setLastRepaymentReceipt(null)}
                className="flex-1 min-h-[40px] rounded-xl bg-[#0A84FF] text-xs font-semibold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
