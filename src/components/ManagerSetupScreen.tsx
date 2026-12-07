import React, { useState } from 'react';
import { ManagerProfile, StoreWorkspace } from '../types/pos';
import { BrandMark } from './BrandMark';

export interface AssistantManagerAssignment {
  storeId: string; // 'NEW_STORE' for the store being created
  branchId: string; // 'NEW_BRANCH' for the new store's primary branch
  mode: 'existing_worker' | 'new';
  workerId?: string;
  fullName: string;
  contact: string;
  pin: string;
}

export interface ManagerSignupPayload {
  managerName: string;
  contact: string;
  pin: string;
  storeName: string;
  location: string;
  phone: string;
  employeeCount: number;
  estimatedGoodsCount: number;
  currency: string;
  secondBranchName: string;
  secondBranchLocation: string;
  includeSampleData: boolean;
  assistantAssignments?: AssistantManagerAssignment[];
}

interface ManagerSetupScreenProps {
  existingManager?: ManagerProfile | null;
  existingManagerStores?: StoreWorkspace[];
  onCompleteSignup: (payload: ManagerSignupPayload) => void;
  onGoToSignIn: () => void;
  onCancelToDashboard?: () => void;
}

const DEFAULT_CURRENCY = 'UGX';

export const ManagerSetupScreen: React.FC<ManagerSetupScreenProps> = ({
  existingManager = null,
  existingManagerStores = [],
  onCompleteSignup,
  onGoToSignIn,
  onCancelToDashboard,
}) => {
  const isAddingStoreByManager = Boolean(existingManager);
  // Show assistant manager assignment when manager already has 2+ stores (so creating another gives > 2 stores)
  const requiresAssistantManagers =
    isAddingStoreByManager && existingManagerStores.length >= 2;

  const [managerName, setManagerName] = useState(existingManager?.fullName ?? '');
  const [contact, setContact] = useState(existingManager?.contact ?? '');
  const [pin, setPin] = useState(existingManager?.pin ?? '');
  const [storeName, setStoreName] = useState('');
  const [location, setLocation] = useState('');
  const [phone, setPhone] = useState('');
  const [employeeCount, setEmployeeCount] = useState('4');
  const [estimatedGoodsCount, setEstimatedGoodsCount] = useState('120');
  const [includeSampleData, setIncludeSampleData] = useState(true);

  // Assistant manager assignments per store when manager has > 2 stores
  const [assignments, setAssignments] = useState<
    Record<
      string,
      {
        mode: 'existing_worker' | 'new';
        workerId: string;
        fullName: string;
        contact: string;
        pin: string;
      }
    >
  >(() => {
    const initial: Record<
      string,
      {
        mode: 'existing_worker' | 'new';
        workerId: string;
        fullName: string;
        contact: string;
        pin: string;
      }
    > = {};

    for (const store of existingManagerStores) {
      const existingAsst = store.assistantManagers?.[0];
      const firstWorker = store.workers[0];
      initial[store.id] = {
        mode: existingAsst ? 'new' : firstWorker ? 'existing_worker' : 'new',
        workerId: firstWorker?.id ?? '',
        fullName: existingAsst?.fullName ?? '',
        contact: existingAsst?.contact ?? '',
        pin: existingAsst?.pin ?? '',
      };
    }

    initial['NEW_STORE'] = {
      mode: 'new',
      workerId: '',
      fullName: '',
      contact: '',
      pin: '',
    };

    return initial;
  });

  const [error, setError] = useState('');

  const updateAssignment = (
    storeId: string,
    patch: Partial<{
      mode: 'existing_worker' | 'new';
      workerId: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => {
    setAssignments((prev) => ({
      ...prev,
      [storeId]: {
        ...(prev[storeId] ?? {
          mode: 'new',
          workerId: '',
          fullName: '',
          contact: '',
          pin: '',
        }),
        ...patch,
      },
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!managerName.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (!contact.trim()) {
      setError('Enter your email or phone number.');
      return;
    }
    if (!/^\d{4}$/.test(pin.trim())) {
      setError('Manager PIN must be exactly 4 digits.');
      return;
    }
    if (!storeName.trim()) {
      setError('Enter your store name.');
      return;
    }
    if (!location.trim()) {
      setError('Enter your store location.');
      return;
    }

    const empCount = Math.max(1, Math.floor(Number(employeeCount) || 1));
    const goodsCount = Math.max(1, Math.floor(Number(estimatedGoodsCount) || 1));

    let builtAssignments: AssistantManagerAssignment[] | undefined;

    if (requiresAssistantManagers) {
      builtAssignments = [];
      const allStoreEntries = [
        ...existingManagerStores.map((s) => ({
          storeId: s.id,
          storeName: s.storeConfig.storeName,
          branchId: s.branches[0]?.id ?? '',
          workers: s.workers,
        })),
        {
          storeId: 'NEW_STORE',
          storeName: storeName.trim(),
          branchId: 'NEW_BRANCH',
          workers: [],
        },
      ];

      for (const entry of allStoreEntries) {
        const draft = assignments[entry.storeId];
        if (!draft) {
          setError(`Select an assistant manager for ${entry.storeName}.`);
          return;
        }

        if (draft.mode === 'existing_worker') {
          const worker = entry.workers.find((w) => w.id === draft.workerId);
          if (!worker) {
            setError(`Select a staff member for ${entry.storeName}.`);
            return;
          }
          const slug = worker.fullName.toLowerCase().replace(/\s+/g, '.');
          builtAssignments.push({
            storeId: entry.storeId,
            branchId: worker.branchId || entry.branchId,
            mode: 'existing_worker',
            workerId: worker.id,
            fullName: worker.fullName,
            contact: draft.contact.trim() || `${slug}@store.com`,
            pin: worker.pin,
          });
        } else {
          if (!draft.fullName.trim()) {
            setError(`Enter assistant manager name for ${entry.storeName}.`);
            return;
          }
          if (!draft.contact.trim()) {
            setError(`Enter assistant manager email/phone for ${entry.storeName}.`);
            return;
          }
          if (!/^\d{4}$/.test(draft.pin.trim())) {
            setError(`Assistant manager PIN for ${entry.storeName} must be 4 digits.`);
            return;
          }
          builtAssignments.push({
            storeId: entry.storeId,
            branchId: entry.branchId,
            mode: 'new',
            fullName: draft.fullName.trim(),
            contact: draft.contact.trim(),
            pin: draft.pin.trim(),
          });
        }
      }
    }

    setError('');
    onCompleteSignup({
      managerName: managerName.trim(),
      contact: contact.trim(),
      pin: pin.trim(),
      storeName: storeName.trim(),
      location: location.trim(),
      phone: phone.trim() || '+256 700 000 000',
      employeeCount: empCount,
      estimatedGoodsCount: goodsCount,
      currency: DEFAULT_CURRENCY,
      secondBranchName: '',
      secondBranchLocation: '',
      includeSampleData,
      assistantAssignments: builtAssignments,
    });
  };

  return (
    <div className="min-h-screen bg-black text-[#F5F5F7] flex flex-col">
      {/* Minimal Header (no boundary on mobile, full header on desktop/tablet) */}
      <header className="sm:border-b sm:border-white/[0.08] sm:bg-black/80 sm:backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-11 sm:h-14 flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap">
            <BrandMark className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-white shrink-0" />
            Point of Sale
          </span>

          {isAddingStoreByManager && onCancelToDashboard ? (
            <button
              type="button"
              onClick={onCancelToDashboard}
              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap py-1.5 sm:py-2"
            >
              Back to Dashboard
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToSignIn}
              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap py-1.5 sm:py-2"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Registration Form */}
      <main className="flex-1 flex items-start sm:items-center justify-center px-4 sm:px-6 py-3 sm:py-12">
        <div className="w-full max-w-2xl">
          <div className="text-center mb-3.5 sm:mb-8">
            <h1 className="text-2xl sm:text-4xl font-display font-semibold tracking-[-0.03em] text-white">
              {isAddingStoreByManager ? 'Register new store' : 'Register your store'}
            </h1>
            <p className="text-xs sm:text-sm text-[#86868B] mt-1 sm:mt-2">
              {isAddingStoreByManager
                ? `Adding store #${existingManagerStores.length + 1} under ${existingManager?.fullName}`
                : 'Enter your manager and business details to set up your Point of Sale.'}
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl sm:rounded-3xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-8 space-y-3.5 sm:space-y-6"
          >
            {/* Manager Details */}
            <div className="space-y-2.5 sm:space-y-4">
              <h2 className="text-xs font-medium text-[#86868B]">Manager Details</h2>

              <div className="grid grid-cols-12 gap-2.5 sm:gap-3.5">
                <div className="col-span-12 sm:col-span-4">
                  <label
                    htmlFor="mgr-name"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5"
                  >
                    Full Name
                  </label>
                  <input
                    id="mgr-name"
                    type="text"
                    value={managerName}
                    disabled={isAddingStoreByManager}
                    onChange={(e) => setManagerName(e.target.value)}
                    placeholder="Sarah Nakato"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] disabled:opacity-60"
                  />
                </div>

                <div className="col-span-7 sm:col-span-5">
                  <label
                    htmlFor="mgr-contact"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5"
                  >
                    Email or Phone
                  </label>
                  <input
                    id="mgr-contact"
                    type="text"
                    value={contact}
                    disabled={isAddingStoreByManager}
                    onChange={(e) => setContact(e.target.value)}
                    placeholder="sarah@store.com"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] disabled:opacity-60"
                  />
                </div>

                <div className="col-span-5 sm:col-span-3">
                  <label
                    htmlFor="mgr-pin"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5 whitespace-nowrap"
                  >
                    <span className="sm:hidden">4-Digit PIN</span>
                    <span className="hidden sm:inline">Manager 4-Digit PIN</span>
                  </label>
                  <input
                    id="mgr-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    disabled={isAddingStoreByManager}
                    onChange={(e) =>
                      setPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    placeholder="••••"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm font-mono tracking-widest text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] disabled:opacity-60"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-white/[0.06]" />

            {/* Store Details */}
            <div className="space-y-2.5 sm:space-y-4">
              <h2 className="text-xs font-medium text-[#86868B]">Store Information</h2>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
                <div>
                  <label
                    htmlFor="store-name"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5"
                  >
                    Store Name
                  </label>
                  <input
                    id="store-name"
                    type="text"
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    placeholder="Ntinda Fresh Mart"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="store-location"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5"
                  >
                    <span className="sm:hidden">Location</span>
                    <span className="hidden sm:inline">Location / Address</span>
                  </label>
                  <input
                    id="store-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Ntinda Main Road"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5 sm:gap-3.5">
                <div className="col-span-12 sm:col-span-6">
                  <label
                    htmlFor="store-phone"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5"
                  >
                    Store Phone
                  </label>
                  <input
                    id="store-phone"
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+256 700 412 800"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div className="col-span-6 sm:col-span-3">
                  <label
                    htmlFor="emp-count"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5 whitespace-nowrap"
                  >
                    <span className="sm:hidden">Employees</span>
                    <span className="hidden sm:inline">Number of Employees</span>
                  </label>
                  <input
                    id="emp-count"
                    type="number"
                    min={1}
                    value={employeeCount}
                    onChange={(e) => setEmployeeCount(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div className="col-span-6 sm:col-span-3">
                  <label
                    htmlFor="goods-count"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1 sm:mb-1.5 whitespace-nowrap"
                  >
                    <span className="sm:hidden">Est. Goods</span>
                    <span className="hidden sm:inline">Estimated Goods</span>
                  </label>
                  <input
                    id="goods-count"
                    type="number"
                    min={1}
                    value={estimatedGoodsCount}
                    onChange={(e) => setEstimatedGoodsCount(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 sm:px-3.5 py-2 sm:py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>
            </div>

            {/* Assistant Manager Assignment when Manager has > 2 stores */}
            {requiresAssistantManagers && (
              <>
                <div className="border-t border-white/[0.06]" />
                <div className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Assign Assistant Manager for All Stores
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      You now manage more than two stores. Select or create an assistant manager for each store.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {[
                      ...existingManagerStores.map((s) => ({
                        key: s.id,
                        label: `${s.storeConfig.storeName} (${s.storeConfig.location})`,
                        workers: s.workers,
                      })),
                      {
                        key: 'NEW_STORE',
                        label: `${storeName.trim() || 'New Store'} (New)`,
                        workers: [],
                      },
                    ].map((entry) => {
                      const draft = assignments[entry.key] ?? {
                        mode: 'new',
                        workerId: '',
                        fullName: '',
                        contact: '',
                        pin: '',
                      };

                      return (
                        <div
                          key={entry.key}
                          className="rounded-2xl border border-white/[0.08] bg-black/40 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">
                              {entry.label}
                            </span>

                            {entry.workers.length > 0 && (
                              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.06] text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateAssignment(entry.key, {
                                      mode: 'existing_worker',
                                      workerId:
                                        draft.workerId || entry.workers[0]?.id || '',
                                    })
                                  }
                                  className={`px-2.5 py-1 rounded-md font-medium ${
                                    draft.mode === 'existing_worker'
                                      ? 'bg-[#2C2C2E] text-white'
                                      : 'text-[#86868B]'
                                  }`}
                                >
                                  Select Staff
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateAssignment(entry.key, { mode: 'new' })
                                  }
                                  className={`px-2.5 py-1 rounded-md font-medium ${
                                    draft.mode === 'new'
                                      ? 'bg-[#2C2C2E] text-white'
                                      : 'text-[#86868B]'
                                  }`}
                                >
                                  New Person
                                </button>
                              </div>
                            )}
                          </div>

                          {draft.mode === 'existing_worker' &&
                          entry.workers.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <select
                                value={draft.workerId}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    workerId: e.target.value,
                                  })
                                }
                                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
                              >
                                {entry.workers.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.fullName} ({w.role} · PIN {w.pin})
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    contact: e.target.value,
                                  })
                                }
                                placeholder="Login email or phone (optional)"
                                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                value={draft.fullName}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    fullName: e.target.value,
                                  })
                                }
                                placeholder="Full Name"
                                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    contact: e.target.value,
                                  })
                                }
                                placeholder="Email or Phone"
                                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={4}
                                value={draft.pin}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    pin: e.target.value.replace(/\D/g, '').slice(0, 4),
                                  })
                                }
                                placeholder="4-digit PIN"
                                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <label className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-black/40 px-3 sm:px-4 py-2.5 sm:py-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSampleData}
                onChange={(e) => setIncludeSampleData(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-black text-[#0A84FF] focus:ring-[#0A84FF] shrink-0"
              />
              <div>
                <span className="text-xs font-medium text-white block">
                  Pre-load starter retail catalog & sample cashiers
                </span>
                <span className="text-[11px] text-[#86868B] block">
                  Uncheck to start with a blank inventory and add items manually
                </span>
              </div>
            </label>

            {error && <p className="text-xs font-medium text-[#FF453A]">{error}</p>}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#0A84FF] py-2.5 sm:py-3 px-5 text-sm font-semibold text-white hover:bg-[#0077ED] transition-colors"
            >
              {isAddingStoreByManager
                ? 'Save New Store'
                : 'Create Store & Continue to Login'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
};
