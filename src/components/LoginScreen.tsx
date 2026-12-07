import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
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
  const [googleNotice, setGoogleNotice] = useState('');
  const [pendingWorkerShop, setPendingWorkerShop] = useState<{
    store: StoreWorkspace;
    branch: Branch;
  } | null>(null);

  useEffect(() => {
    setRoleTab(initialTab);
  }, [initialTab]);

  const handleManagerContinue = (e: React.FormEvent) => {
    e.preventDefault();
    const contactInput = mgrContact.trim().toLowerCase();
    const shopInput = mgrShopName.trim().toLowerCase();

    if (!contactInput || !shopInput) {
      setMgrError('Enter your email or phone number and shop name.');
      return;
    }

    // 1. Check primary store managers (match email or phone)
    for (const store of stores) {
      const contactMatches =
        store.manager.contact.trim().toLowerCase() === contactInput ||
        (store.manager.phone?.trim().toLowerCase() === contactInput);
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
    <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col items-center justify-center px-5 py-4 sm:py-8">
      <main className="w-full max-w-[380px] mx-auto space-y-4 sm:space-y-5">
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex items-center justify-center gap-2 text-sm sm:text-base font-display font-semibold tracking-tight text-white">
            <BrandMark className="h-4 w-4 sm:h-5 sm:w-5 text-white shrink-0" />
            <span>Point of Sale</span>
          </div>
        </div>

        <div className="text-center space-y-1.5">
          <h1 className="text-3xl sm:text-[34px] font-display font-bold tracking-[-0.03em] text-white">
            Welcome back
          </h1>
          <p className="text-xs sm:text-sm text-[#A1A1A6]">
            Sign in to pick up where you left off.
          </p>
        </div>

        {/* Worker | Manager Segmented Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#1C1C1E]">
          <button
            type="button"
            onClick={() => {
              setRoleTab('worker');
              setMgrError('');
              setGoogleNotice('');
            }}
            className={`rounded-full py-1.5 sm:py-2 text-xs font-semibold transition-colors ${
              roleTab === 'worker'
                ? 'bg-[#2C2C2E] text-white'
                : 'text-[#8E8E93] hover:text-white'
            }`}
          >
            Worker
          </button>
          <button
            type="button"
            onClick={() => {
              setRoleTab('manager');
              setWorkerError('');
              setGoogleNotice('');
            }}
            className={`rounded-full py-1.5 sm:py-2 text-xs font-semibold transition-colors ${
              roleTab === 'manager'
                ? 'bg-[#2C2C2E] text-white'
                : 'text-[#8E8E93] hover:text-white'
            }`}
          >
            Manager
          </button>
        </div>

        {roleTab === 'manager' ? (
          <form onSubmit={handleManagerContinue} className="space-y-3.5 sm:space-y-4">
            <div>
              <label
                htmlFor="login-mgr-contact"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Email or Phone Number
              </label>
              <input
                id="login-mgr-contact"
                type="text"
                value={mgrContact}
                onChange={(e) => {
                  setMgrContact(e.target.value);
                  setGoogleNotice('');
                }}
                placeholder="sarah@store.com"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="login-mgr-shop"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Shop Name
              </label>
              <input
                id="login-mgr-shop"
                type="text"
                value={mgrShopName}
                onChange={(e) => {
                  setMgrShopName(e.target.value);
                  setGoogleNotice('');
                }}
                placeholder="Downtown Supermarket"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            {mgrError && (
              <p className="text-xs font-medium text-[#FF453A]">{mgrError}</p>
            )}

            <button
              type="submit"
              className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1"
            >
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleWorkerContinue} className="space-y-3.5 sm:space-y-4">
            <div>
              <label
                htmlFor="login-worker-shop"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Shop Name
              </label>
              <input
                id="login-worker-shop"
                type="text"
                value={workerShopName}
                onChange={(e) => {
                  setWorkerShopName(e.target.value);
                  setGoogleNotice('');
                }}
                placeholder="Downtown Supermarket"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="login-worker-location"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Location
              </label>
              <input
                id="login-worker-location"
                type="text"
                value={workerLocation}
                onChange={(e) => {
                  setWorkerLocation(e.target.value);
                  setGoogleNotice('');
                }}
                placeholder="Plot 14 Kampala Road"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            {workerError && (
              <p className="text-xs font-medium text-[#FF453A]">{workerError}</p>
            )}

            <button
              type="submit"
              className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1"
            >
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {roleTab === 'manager' && (
          <>
            {/* Divider + Google Sign-In Option */}
            <div className="space-y-3.5">
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-white/[0.1]" />
                <span className="text-xs text-[#8E8E93]">or</span>
                <div className="flex-1 h-px bg-white/[0.1]" />
              </div>

              <button
                type="button"
                onClick={() =>
                  setGoogleNotice(
                    'Google Sign-In will be activated once cloud sync is connected. Sign in with your store details above for now.'
                  )
                }
                className="w-full rounded-full bg-[#1C1C1E] hover:bg-[#252528] border border-white/[0.06] py-3 px-5 text-sm font-semibold text-white transition-colors flex items-center justify-center gap-2.5"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Sign in with Google</span>
              </button>

              {googleNotice && (
                <p className="text-xs text-[#8E8E93] text-center leading-relaxed">
                  {googleNotice}
                </p>
              )}
            </div>

            <p className="text-center text-xs sm:text-sm text-[#A1A1A6] pt-1">
              New here?{' '}
              <button
                type="button"
                onClick={onGoToSignup}
                className="font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
              >
                Register your store
              </button>
            </p>
          </>
        )}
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
