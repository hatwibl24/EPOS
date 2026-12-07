import React, { useEffect, useState } from 'react';
import { AssistantManager, Branch, StoreWorkspace, Worker } from '../types/pos';
import { PinModal } from './PinModal';
import { BrandMark } from './BrandMark';

type LoginRoleTab = 'worker' | 'manager';

interface LoginScreenProps {
  stores: StoreWorkspace[];
  initialTab?: LoginRoleTab;
  hintStoreId?: string | null;
  onUnlockWorker: (storeId: string, worker: Worker, branchId: string) => void;
  onUnlockManager: (
    storeId: string,
    branchId: string,
    assistantManager?: AssistantManager | null
  ) => void;
  onGoToSignup: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  stores,
  initialTab = 'worker',
  hintStoreId,
  onUnlockWorker,
  onUnlockManager,
  onGoToSignup,
}) => {
  const [roleTab, setRoleTab] = useState<LoginRoleTab>(initialTab);

  // Manager login inputs
  const [mgrContact, setMgrContact] = useState('');
  const [mgrShopName, setMgrShopName] = useState('');
  const [mgrError, setMgrError] = useState('');
  const [pendingManagerMatch, setPendingManagerMatch] = useState<{
    store: StoreWorkspace;
    branch: Branch;
    fullName: string;
    roleLabel: string;
    pin: string;
    assistantManager: AssistantManager | null;
  } | null>(null);

  // Worker login inputs (Shop Name + Location -> Worker PIN lookup)
  const [workerShopName, setWorkerShopName] = useState('');
  const [workerLocation, setWorkerLocation] = useState('');
  const [workerError, setWorkerError] = useState('');
  const [pendingWorkerShop, setPendingWorkerShop] = useState<{
    store: StoreWorkspace;
    branch: Branch;
  } | null>(null);

  useEffect(() => {
    setRoleTab(initialTab);
  }, [initialTab]);

  const referenceStore =
    (hintStoreId ? stores.find((s) => s.id === hintStoreId) : null) ??
    stores[stores.length - 1] ??
    stores[0];

  const handleManagerContinue = (e: React.FormEvent) => {
    e.preventDefault();
    const contactInput = mgrContact.trim().toLowerCase();
    const shopInput = mgrShopName.trim().toLowerCase();

    if (!contactInput || !shopInput) {
      setMgrError('Enter your email or phone number and shop name.');
      return;
    }

    // 1. Check primary store managers
    for (const store of stores) {
      const contactMatches =
        store.manager.contact.trim().toLowerCase() === contactInput;
      if (contactMatches) {
        const matchedBranch =
          store.branches.find((b) => b.name.trim().toLowerCase() === shopInput) ??
          (store.storeConfig.storeName.trim().toLowerCase() === shopInput
            ? store.branches[0]
            : undefined);

        if (matchedBranch) {
          setMgrError('');
          setPendingManagerMatch({
            store,
            branch: matchedBranch,
            fullName: store.manager.fullName,
            roleLabel: 'Manager',
            pin: store.manager.pin,
            assistantManager: null,
          });
          return;
        }
      }

      // 2. Check assistant managers assigned to this store
      const assistant = (store.assistantManagers ?? []).find(
        (am) => am.contact.trim().toLowerCase() === contactInput
      );
      if (assistant) {
        const assignedBranch =
          store.branches.find((b) => b.id === assistant.branchId) ?? store.branches[0];
        if (
          assignedBranch &&
          (assignedBranch.name.trim().toLowerCase() === shopInput ||
            store.storeConfig.storeName.trim().toLowerCase() === shopInput)
        ) {
          setMgrError('');
          setPendingManagerMatch({
            store,
            branch: assignedBranch,
            fullName: assistant.fullName,
            roleLabel: 'Assistant Manager',
            pin: assistant.pin,
            assistantManager: assistant,
          });
          return;
        }
      }
    }

    setMgrError('No manager account matches that email/number and shop name.');
  };

  const handleWorkerContinue = (e: React.FormEvent) => {
    e.preventDefault();
    const shopInput = workerShopName.trim().toLowerCase();
    const locationInput = workerLocation.trim().toLowerCase();

    if (!shopInput || !locationInput) {
      setWorkerError('Enter the shop name and location.');
      return;
    }

    let matchedStore: StoreWorkspace | null = null;
    let matchedBranch: Branch | null = null;

    for (const store of stores) {
      const branch = store.branches.find(
        (b) =>
          b.name.trim().toLowerCase() === shopInput &&
          b.address.trim().toLowerCase() === locationInput
      );
      if (branch) {
        matchedStore = store;
        matchedBranch = branch;
        break;
      }
    }

    if (!matchedStore || !matchedBranch) {
      setWorkerError('No shop matches that name and location.');
      return;
    }

    const branchWorkers = matchedStore.workers.filter(
      (w) => w.branchId === matchedBranch.id
    );
    const branchAssistants = (matchedStore.assistantManagers ?? []).filter(
      (am) => !am.branchId || am.branchId === matchedBranch.id
    );
    if (branchWorkers.length === 0 && branchAssistants.length === 0) {
      setWorkerError('No workers are registered at this shop yet.');
      return;
    }

    setWorkerError('');
    setPendingWorkerShop({ store: matchedStore, branch: matchedBranch });
  };

  return (
    <div className="min-h-screen bg-black text-[#F5F5F7] flex flex-col">
      {/* Minimal Header (Desktop/Tablet) */}
      <header className="hidden sm:block border-b border-white/[0.08] bg-black/80 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap">
            <BrandMark className="h-4 w-4 text-white shrink-0" />
            Point of Sale
          </span>

          <button
            type="button"
            onClick={onGoToSignup}
            className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap py-2"
          >
            Register Store
          </button>
        </div>
      </header>

      {/* Mobile Top Action (no header bar) */}
      <div className="sm:hidden flex items-center justify-end px-4 pt-4">
        <button
          type="button"
          onClick={onGoToSignup}
          className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap py-1.5"
        >
          Register Store
        </button>
      </div>

      {/* Main Centered Sign In */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 pt-3 pb-8 sm:py-12">
        <div className="w-full max-w-md">
          <div className="text-center mb-6 sm:mb-8">
            <div className="flex items-center justify-center gap-3">
              <h1 className="text-3xl sm:text-4xl font-display font-semibold tracking-[-0.03em] text-white">
                Sign in
              </h1>
              <span
                className="sm:hidden h-5 w-px bg-white/[0.16] shrink-0"
                aria-hidden="true"
              />
              <span className="sm:hidden inline-flex items-center gap-1.5 text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap">
                <BrandMark className="h-4 w-4 text-white shrink-0" />
                Point of Sale
              </span>
            </div>
            <p className="text-sm text-[#86868B] mt-2">
              {roleTab === 'manager'
                ? 'Full access to store overview, inventory, team, and sales.'
                : 'Enter your shop details, then enter your personal worker PIN.'}
            </p>
          </div>

          <div className="rounded-3xl border border-white/[0.08] bg-[#141416] p-5 sm:p-7 space-y-6">
            {/* Worker | Manager Segmented Toggle */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setRoleTab('worker');
                  setMgrError('');
                }}
                className={`rounded-lg py-2 text-xs font-medium transition-colors ${
                  roleTab === 'worker'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                Worker
              </button>
              <button
                type="button"
                onClick={() => {
                  setRoleTab('manager');
                  setWorkerError('');
                }}
                className={`rounded-lg py-2 text-xs font-medium transition-colors ${
                  roleTab === 'manager'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                Manager
              </button>
            </div>

            {roleTab === 'manager' ? (
              <form onSubmit={handleManagerContinue} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-mgr-contact"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Email or Phone Number
                  </label>
                  <input
                    id="login-mgr-contact"
                    type="text"
                    value={mgrContact}
                    onChange={(e) => setMgrContact(e.target.value)}
                    placeholder="sarah@store.com"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-mgr-shop"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Shop Name
                  </label>
                  <input
                    id="login-mgr-shop"
                    type="text"
                    value={mgrShopName}
                    onChange={(e) => setMgrShopName(e.target.value)}
                    placeholder="Downtown Supermarket"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                {mgrError && (
                  <p className="text-xs font-medium text-[#FF453A]">{mgrError}</p>
                )}

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#0A84FF] py-3 px-4 text-sm font-semibold text-white hover:bg-[#0077ED] transition-colors"
                >
                  Continue to PIN
                </button>

                {referenceStore && (
                  <p className="text-[11px] text-[#6E6E73] text-center pt-1">
                    {referenceStore.manager.contact} · {referenceStore.storeConfig.storeName} ·
                    PIN{' '}
                    <span className="font-mono tabular-nums">
                      {referenceStore.manager.pin}
                    </span>
                  </p>
                )}
              </form>
            ) : (
              <form onSubmit={handleWorkerContinue} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-worker-shop"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Shop Name
                  </label>
                  <input
                    id="login-worker-shop"
                    type="text"
                    value={workerShopName}
                    onChange={(e) => setWorkerShopName(e.target.value)}
                    placeholder="Downtown Supermarket"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-worker-location"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Location
                  </label>
                  <input
                    id="login-worker-location"
                    type="text"
                    value={workerLocation}
                    onChange={(e) => setWorkerLocation(e.target.value)}
                    placeholder="Plot 14 Kampala Road"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                {workerError && (
                  <p className="text-xs font-medium text-[#FF453A]">{workerError}</p>
                )}

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#0A84FF] py-3 px-4 text-sm font-semibold text-white hover:bg-[#0077ED] transition-colors"
                >
                  Continue to PIN
                </button>

                {referenceStore && referenceStore.branches[0] && (
                  <p className="text-[11px] text-[#6E6E73] text-center pt-1">
                    {referenceStore.branches[0].name} · {referenceStore.branches[0].address}
                    {referenceStore.workers.length > 0 && (
                      <>
                        {' '}
                        · Worker PINs:{' '}
                        <span className="font-mono tabular-nums">
                          {referenceStore.workers
                            .filter((w) => w.branchId === referenceStore.branches[0].id)
                            .map((w) => w.pin)
                            .join(', ')}
                        </span>
                      </>
                    )}
                  </p>
                )}
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Manager / Assistant Manager 4-Digit PIN Modal */}
      <PinModal
        isOpen={pendingManagerMatch !== null}
        title={pendingManagerMatch?.fullName ?? ''}
        subtitle={
          pendingManagerMatch
            ? `${pendingManagerMatch.roleLabel} · ${pendingManagerMatch.branch.name}`
            : ''
        }
        expectedPin={pendingManagerMatch?.pin ?? ''}
        demoPinHint={pendingManagerMatch?.pin ?? ''}
        onSuccess={() => {
          if (pendingManagerMatch) {
            const { store, branch, assistantManager } = pendingManagerMatch;
            setPendingManagerMatch(null);
            onUnlockManager(store.id, branch.id, assistantManager);
          }
        }}
        onClose={() => setPendingManagerMatch(null)}
      />

      {/* Worker 4-Digit PIN Modal (identifies worker by PIN inside the verified shop) */}
      <PinModal
        isOpen={pendingWorkerShop !== null}
        title={pendingWorkerShop?.branch.name ?? ''}
        subtitle={
          pendingWorkerShop
            ? `${pendingWorkerShop.branch.address} · Worker Sign In`
            : ''
        }
        onValidatePin={(enteredPin) => {
          if (!pendingWorkerShop) return { ok: false, error: 'Shop not selected.' };
          const { store, branch } = pendingWorkerShop;
          const worker = store.workers.find(
            (w) => w.branchId === branch.id && w.pin === enteredPin
          );

          if (worker) {
            if (worker.status === 'Suspended') {
              return {
                ok: false,
                error: 'Account suspended. Contact your manager.',
              };
            }
            setPendingWorkerShop(null);
            onUnlockWorker(store.id, worker, branch.id);
            return { ok: true };
          }

          // Also allow Assistant Managers assigned to this branch to sign in via Worker PIN
          const matchedAssistant = (store.assistantManagers ?? []).find(
            (am) =>
              (!am.branchId || am.branchId === branch.id) &&
              am.pin === enteredPin
          );
          if (matchedAssistant) {
            const assistantAsWorker: Worker = {
              id: matchedAssistant.workerId ?? matchedAssistant.id,
              fullName: matchedAssistant.fullName,
              branchId: branch.id,
              role: 'Supervisor',
              pin: matchedAssistant.pin,
              status: 'Active',
            };
            setPendingWorkerShop(null);
            onUnlockWorker(store.id, assistantAsWorker, branch.id);
            return { ok: true };
          }

          return { ok: false, error: 'Invalid worker PIN for this shop.' };
        }}
        onClose={() => setPendingWorkerShop(null)}
      />
    </div>
  );
};
