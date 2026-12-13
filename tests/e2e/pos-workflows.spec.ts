import { expect, test, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';

interface StoreSeedConfig {
  managerName: string;
  managerEmail: string;
  managerPhone: string;
  managerPin: string;
  storeName: string;
  location: string;
  weeklyTarget?: string;
  workers: Array<{ name: string; pin: string }>;
  extraBranch?: {
    name: string;
    location: string;
    workers: Array<{ name: string; pin: string }>;
  };
  assignAssistantName?: string;
  assistantContact?: string;
}

async function attachErrorListeners(page: Page, errors: string[]) {
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
}

async function startFreshApp(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
}

async function registerStoreViaUI(page: Page, cfg: StoreSeedConfig) {
  // Phase 1: Manager Details
  await page.locator('#mgr-name').fill(cfg.managerName);
  await page.locator('#mgr-email').fill(cfg.managerEmail);
  await page.locator('#mgr-phone').fill(cfg.managerPhone);
  await page.locator('#mgr-pin').fill(cfg.managerPin);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Phase 2: Store Information
  await expect(page.getByRole('heading', { name: 'Store information' })).toBeVisible();
  await page.locator('#unit-primary-name').fill(cfg.storeName);
  await page.locator('#unit-primary-location').fill(cfg.location);
  await page.locator('#unit-primary-emp').fill(String(cfg.workers.length));
  await page.locator('#unit-primary-goods').fill('40');
  if (cfg.weeklyTarget) {
    await page.locator('#unit-primary-target').fill(cfg.weeklyTarget);
  }

  if (cfg.extraBranch) {
    await page.getByRole('button', { name: 'Add branch' }).click();
    const nameInputs = page.locator('input[id$="-name"]');
    const locationInputs = page.locator('input[id$="-location"]');
    const empInputs = page.locator('input[id$="-emp"]');
    const goodsInputs = page.locator('input[id$="-goods"]');
    await nameInputs.nth(1).fill(cfg.extraBranch.name);
    await locationInputs.nth(1).fill(cfg.extraBranch.location);
    await empInputs.nth(1).fill(String(cfg.extraBranch.workers.length));
    await goodsInputs.nth(1).fill('25');
  }

  await page.getByRole('button', { name: 'Continue' }).click();

  // Phase 3: Checkout & launch setup
  await expect(page.getByRole('heading', { name: 'Checkout & launch setup' })).toBeVisible();
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  await page.getByRole('button', { name: 'MTN MoMo', exact: true }).click();
  if (cfg.extraBranch) {
    await page.getByRole('button', { name: 'Apply to all branches' }).click();
  }
  await page.getByRole('button', { name: 'Continue' }).click();

  // Phase 4: Verify email OTP (3 - 3)
  await expect(page.getByRole('heading', { name: 'Verify email' })).toBeVisible();
  await page.getByRole('button', { name: 'Send code' }).click();

  const codeBanner = page.locator('text=/\\d{3}-\\d{3}/').first();
  await expect(codeBanner).toBeVisible();
  const codeText = (await codeBanner.innerText()).trim();
  const match = codeText.match(/(\d{3})-(\d{3})/);
  if (!match) {
    throw new Error(`Could not extract 6-digit OTP from "${codeText}"`);
  }
  const sixDigits = `${match[1]}${match[2]}`;
  for (let i = 0; i < 6; i++) {
    await page.getByLabel(`Verification digit ${i + 1}`).fill(sixDigits[i]);
  }

  const totalWorkers = cfg.workers.length + (cfg.extraBranch?.workers.length ?? 0);
  if (totalWorkers === 0) {
    await page.getByRole('button', { name: 'Verify & Open Dashboard' }).click();
    await expect(page.getByRole('heading', { name: cfg.storeName, level: 1 })).toBeVisible();
    return;
  }

  await page.getByRole('button', { name: 'Verify', exact: true }).click();

  // Phase 5: Staff setup
  await expect(page.getByRole('heading', { name: 'Lastly, your staff' })).toBeVisible();
  for (let i = 0; i < cfg.workers.length; i++) {
    await page.getByLabel(`${cfg.storeName} cashier ${i + 1} full name`).fill(cfg.workers[i].name);
    await page.getByLabel(`${cfg.storeName} cashier ${i + 1} 4-digit PIN`).fill(cfg.workers[i].pin);
  }
  if (cfg.extraBranch) {
    for (let i = 0; i < cfg.extraBranch.workers.length; i++) {
      await page
        .getByLabel(`${cfg.extraBranch.name} cashier ${i + 1} full name`)
        .fill(cfg.extraBranch.workers[i].name);
      await page
        .getByLabel(`${cfg.extraBranch.name} cashier ${i + 1} 4-digit PIN`)
        .fill(cfg.extraBranch.workers[i].pin);
    }
  }
  await page.getByRole('button', { name: 'Complete Setup' }).click();

  // Single-store goes straight to dashboard; multi-branch prompts Assistant Manager selection per branch
  if (cfg.extraBranch) {
    const popup = page.getByRole('dialog');
    await expect(popup).toBeVisible();

    // Ensure popup cards do not expose plaintext worker PINs
    const popupText = await popup.innerText();
    for (const w of cfg.workers) {
      expect(popupText).not.toContain(w.pin);
    }

    if (cfg.assignAssistantName) {
      await popup.getByRole('button', { name: new RegExp(cfg.assignAssistantName) }).click();
      if (cfg.assistantContact) {
        await popup.locator('#asst-popup-contact').fill(cfg.assistantContact);
      }
      await popup.getByRole('button', { name: /Confirm & Next|Finish Setup/ }).click();
    } else {
      await popup.getByRole('button', { name: /Skip/ }).click();
    }

    // Second branch in popup: skip if second dialog step is open
    const secondSkip = page.getByRole('dialog').getByRole('button', { name: /Skip/ });
    if (await secondSkip.isVisible().catch(() => false)) {
      await secondSkip.click();
    }
  }

  await expect(page.getByRole('heading', { name: cfg.storeName, level: 1 })).toBeVisible();
}

async function loginAsWorker(
  page: Page,
  shopName: string,
  location: string,
  staffName: string,
  pin: string
) {
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByRole('button', { name: 'Worker', exact: true }).click();
  await page.locator('#login-worker-shop').fill(shopName);
  await page.locator('#login-worker-location').fill(location);
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Pick yourself from the "Who's working?" list, then enter the PIN
  await expect(page.getByRole('heading', { name: "Who's working?" })).toBeVisible();
  await page.getByTestId('staff-option').filter({ hasText: staffName }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const ch of pin) {
    await page.keyboard.press(ch);
  }
}

async function loginAsManager(
  page: Page,
  contact: string,
  shopName: string,
  pin: string
) {
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByRole('button', { name: 'Manager', exact: true }).click();
  await page.locator('#login-mgr-contact').fill(contact);
  await page.locator('#login-mgr-shop').fill(shopName);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const ch of pin) {
    await page.keyboard.press(ch);
  }
}

async function openShiftIfNeeded(page: Page, openingFloat = '50000') {
  await expect(page.getByLabel('Search products manually')).toBeVisible();
  const openBtn = page.getByRole('button', { name: /Open Shift to Start Selling/i }).first();
  if (await openBtn.isVisible().catch(() => false)) {
    await openBtn.click();
    const shiftDialog = page.getByRole('dialog', { name: 'Open Register Shift' });
    await expect(shiftDialog).toBeVisible();
    await shiftDialog.locator('#opening-float-input').fill(openingFloat);
    await shiftDialog.getByRole('button', { name: 'Start Shift' }).click();
    await expect(shiftDialog).toHaveCount(0);
  }
}

test.describe('POS Live Browser Integration Workflows', () => {
  test('A. Store setup: manager registration, zero initial sales/revenue, starter items & staff, no exposed PINs', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // Phase 3 should enforce selecting at least one payment method
    await page.locator('#mgr-name').fill('Grace Nabirye');
    await page.locator('#mgr-email').fill('grace.nabirye@example.com');
    await page.locator('#mgr-phone').fill('0701112233');
    await page.locator('#mgr-pin').fill('4729');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#unit-primary-name').fill('Kampala Fresh Mart');
    await page.locator('#unit-primary-location').fill('Ntinda Road');
    await page.locator('#unit-primary-emp').fill('2');
    await page.locator('#unit-primary-goods').fill('40');
    await page.locator('#unit-primary-target').fill('2500000');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Verify Phase 3 requires at least one payment method before advancing
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText('Select at least one payment method to continue.')
    ).toBeVisible();

    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'MTN MoMo', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Send code' }).click();
    const codeText = await page.locator('text=/\\d{3}-\\d{3}/').first().innerText();
    const m = codeText.match(/(\d{3})-(\d{3})/);
    expect(m).not.toBeNull();
    const otp = `${m![1]}${m![2]}`;
    for (let i = 0; i < 6; i++) {
      await page.getByLabel(`Verification digit ${i + 1}`).fill(otp[i]);
    }
    await page.getByRole('button', { name: 'Verify', exact: true }).click();

    await page.getByLabel('Kampala Fresh Mart cashier 1 full name').fill('Peter Kato');
    await page.getByLabel('Kampala Fresh Mart cashier 1 4-digit PIN').fill('3344');
    await page.getByLabel('Kampala Fresh Mart cashier 2 full name').fill('Mary Namono');
    await page.getByLabel('Kampala Fresh Mart cashier 2 4-digit PIN').fill('5566');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Single store opens straight into dashboard with zero sales and zero revenue
    await expect(page.getByRole('heading', { name: 'Kampala Fresh Mart', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: /Today's Revenue/i })).toContainText('UGX 0');
    await expect(page.getByRole('button', { name: /Today's Profit/i })).toContainText('UGX 0');
    await expect(page.getByRole('button', { name: /^Orders/i })).toContainText('0');
    await expect(page.getByRole('button', { name: /^Orders/i })).toContainText('Avg UGX 0');
    await expect(page.getByRole('heading', { name: 'Store Sales Summary' })).toHaveCount(0);

    // Starter products exist in Inventory tab
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();
    await expect(page.getByRole('table').getByText('Fresh Sliced Bread (500g)')).toBeVisible();

    // Team tab lists staff & masks PINs (zero demo/plaintext PINs exposed)
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Team' })
      .click();
    await expect(page.getByRole('table').getByText('Peter Kato')).toBeVisible();
    await expect(page.getByRole('table').getByText('Mary Namono')).toBeVisible();

    const teamBody = await page.locator('main').innerText();
    expect(teamBody).toContain('••••');
    expect(teamBody).not.toContain('3344');
    expect(teamBody).not.toContain('5566');
    expect(teamBody).not.toContain('4729');
    expect(teamBody).not.toContain('1234');
    expect(teamBody).not.toContain('9999');

    // Sales tab shows zero receipts
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Sales' })
      .click();
    await expect(page.getByText(/0 receipts/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('B. Login and sessions: manager, cashier, assistant, PIN keyboard (Backspace/Delete/Enter/repeat), logout & page refresh', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah Nakato',
      managerEmail: 'sarah.real@example.com',
      managerPhone: '0702000111',
      managerPin: '4729',
      storeName: 'Acacia Groceries',
      location: 'Acacia Ave',
      workers: [
        { name: 'Peter Kato', pin: '3344' },
        { name: 'Grace Akello', pin: '1122' },
      ],
      extraBranch: {
        name: 'Acacia West',
        location: 'Kololo Road',
        workers: [{ name: 'Ivan Kato', pin: '7788' }],
      },
      assignAssistantName: 'Grace Akello',
      assistantContact: 'grace.real@example.com',
    });

    // Sign out from Manager Dashboard
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    // Ensure no demo PIN hints exist anywhere on the lock screen
    const lockText = await page.locator('body').innerText();
    expect(lockText).not.toMatch(/demo pin|hint|1234|2345|9999|4729|3344|1122/i);

    // Manager login via physical keyboard + wrong PIN + Backspace/Delete/repeat/Enter
    await page.getByRole('button', { name: 'Manager', exact: true }).click();
    await page.locator('#login-mgr-contact').fill('sarah.real@example.com');
    await page.locator('#login-mgr-shop').fill('Acacia Groceries');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    const pinDialog = page.getByRole('dialog');
    await expect(pinDialog).toBeVisible();

    // Wrong PIN -> displays error
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    await expect(pinDialog.getByText('Incorrect PIN')).toBeVisible();

    // Type '4', '7', '9' -> Backspace removes '9' -> type '2', '8' -> Delete removes '8' -> repeated '2' ignored -> type '9' -> Enter submits
    await page.keyboard.press('4');
    await page.keyboard.press('7');
    await page.keyboard.press('9');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('2');
    await page.keyboard.press('8');
    await page.keyboard.press('Delete');

    await page.evaluate(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '2', repeat: true, bubbles: true })
      );
    });
    const filledDots = pinDialog.locator('div.scale-110');
    await expect(filledDots).toHaveCount(3);

    await page.keyboard.press('9');
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: 'Acacia Groceries', level: 1 })).toBeVisible();

    // Refresh while signed in as Manager -> returns to lock screen (no auth bypass)
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    // Cashier login -> test wrong PIN first, then valid PIN
    await page.getByRole('button', { name: 'Worker', exact: true }).click();
    await page.locator('#login-worker-shop').fill('Acacia Groceries');
    await page.locator('#login-worker-location').fill('Acacia Ave');
    await page.getByRole('button', { name: 'Sign in' }).click();

    // Staff list shows everyone at the branch; pick Peter
    await expect(page.getByRole('heading', { name: "Who's working?" })).toBeVisible();
    await expect(page.getByTestId('staff-option')).toHaveCount(2);
    await page.getByTestId('staff-option').filter({ hasText: 'Peter Kato' }).click();

    const workerPinDialog = page.getByRole('dialog');
    await expect(workerPinDialog).toBeVisible();
    await expect(workerPinDialog.getByRole('heading', { name: 'Peter Kato' })).toBeVisible();
    await page.keyboard.press('9');
    await page.keyboard.press('9');
    await page.keyboard.press('9');
    await page.keyboard.press('9');
    await expect(
      workerPinDialog.getByText('Incorrect PIN · 4 attempts left')
    ).toBeVisible();

    for (const ch of '3344') {
      await page.keyboard.press(ch);
    }
    await expect(page.getByRole('banner').getByText('Peter Kato')).toBeVisible();
    await expect(page.getByLabel('Search products manually')).toBeVisible();

    // Refresh while signed in as Cashier -> returns cleanly to lock screen
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    // Assistant Manager login via Worker tab -> Checkout + Store Dashboard switcher & Sign Out
    await loginAsWorker(page, 'Acacia Groceries', 'Acacia Ave', 'Grace Akello', '1122');
    await expect(page.getByRole('banner').getByText('Grace Akello (Assistant Mgr)')).toBeVisible();
    await page.getByRole('banner').getByRole('tab', { name: 'Store Dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Acacia Groceries', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    // Assistant Manager login via Manager tab -> lands on Store Dashboard -> Sign Out
    await loginAsManager(page, 'grace.real@example.com', 'Acacia Groceries', '1122');
    await expect(page.getByRole('banner').getByText('Grace Akello (Assistant Mgr)')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Acacia Groceries', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('C & F. Cashier checkout and Inventory: Quick Picks, cart quantities, negative/overstock block, Cash & MoMo sales, insufficient payment & change', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah',
      managerEmail: 'sarah.inv@example.com',
      managerPhone: '0703000111',
      managerPin: '4729',
      storeName: 'City Mart',
      location: 'Kampala Central',
      workers: [{ name: 'Peter Kato', pin: '3344' }],
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'City Mart', 'Kampala Central', 'Peter Kato', '3344');
    await openShiftIfNeeded(page);

    const quickPicks = page.getByLabel('Quick picks');
    await expect(quickPicks).toBeVisible();

    const breadQuickPick = quickPicks.getByRole('button', {
      name: /Fresh Sliced Bread \(500g\)/,
    });
    await expect(breadQuickPick).toContainText('28');
    await breadQuickPick.click();
    await expect(breadQuickPick).toContainText('27');

    // Add Farm Fresh Eggs (8 in stock) via Search
    const searchInput = page.getByLabel('Search products manually');
    await searchInput.fill('Farm Fresh Eggs');
    await page.getByRole('button', { name: /Farm Fresh Eggs \(Tray of 30\)/ }).click();

    // Increase Bread qty via '+' -> 2
    await page.locator('table').getByLabel('Increase Fresh Sliced Bread (500g) quantity').click();
    await expect(breadQuickPick).toContainText('26');

    // Attempt to set Eggs direct quantity above stock (99) -> clamped to 8 & notice shown
    const eggsQtyInput = page.locator('table').getByLabel('Quantity for Farm Fresh Eggs (Tray of 30)');
    await eggsQtyInput.fill('99');
    await expect(
      page.getByText('Only 8 units of Farm Fresh Eggs (Tray of 30) available.')
    ).toBeVisible();
    await expect(eggsQtyInput).toHaveValue('8');

    // Clicking '+' past stock 8 is blocked
    await page.locator('table').getByLabel('Increase Farm Fresh Eggs (Tray of 30) quantity').click();
    await expect(eggsQtyInput).toHaveValue('8');

    // Negative/zero input cannot produce negative qty
    await eggsQtyInput.fill('-5');
    await expect(eggsQtyInput).toHaveValue('5');
    await eggsQtyInput.fill('0');
    await eggsQtyInput.blur();
    await expect(eggsQtyInput).toHaveValue('1');

    // Cart total: 2x Bread (9,000) + 1x Eggs (14,500) = UGX 23,500
    const completeSaleBtn = page.getByRole('button', {
      name: 'Complete Sale & Show Receipt',
    });
    await expect(page.locator('aside')).toContainText('UGX 23,500');

    // Insufficient cash payment (10,000 < 23,500)
    const cashInput = page.locator('#desktop-cash-tendered');
    await cashInput.fill('10000');
    await expect(cashInput).toHaveValue('10,000');
    await expect(page.locator('aside')).toContainText('Amount Short');
    await expect(page.locator('aside')).toContainText('UGX 13,500');
    await expect(completeSaleBtn).toBeDisabled();

    // Valid Cash sale: 30,000 -> Change UGX 6,500
    await cashInput.fill('30000');
    await expect(cashInput).toHaveValue('30,000');
    await expect(page.locator('aside')).toContainText('Balance / Change');
    await expect(page.locator('aside')).toContainText('UGX 6,500');
    await expect(completeSaleBtn).toBeEnabled();

    await completeSaleBtn.click();

    const receiptDialog = page.getByRole('dialog');
    await expect(receiptDialog).toContainText('Receipt POS-1001');
    await expect(receiptDialog).toContainText('UGX 23,500');
    await expect(receiptDialog).toContainText('Cash Tendered');
    await expect(receiptDialog).toContainText('UGX 30,000');
    await expect(receiptDialog).toContainText('Balance / Change');
    await expect(receiptDialog).toContainText('UGX 6,500');
    await receiptDialog.getByRole('button', { name: 'New Sale' }).click();

    // Stock permanently reduced: Bread = 26, Eggs = 7
    await expect(breadQuickPick).toContainText('26');
    await searchInput.fill('Farm Fresh Eggs');
    await expect(page.getByRole('listbox')).toContainText('7 in stock');
    await searchInput.press('Escape');

    // Mobile Money (MTN MoMo) sale & insufficient MoMo check
    await quickPicks.getByRole('button', { name: /Whole Fresh Milk \(500ml\)/ }).click();
    await page.getByRole('button', { name: 'Mobile Money', exact: true }).click();
    const momoInput = page.locator('#desktop-momo-amount');
    await momoInput.fill('2000');
    await expect(page.locator('aside')).toContainText('Amount Short');
    await expect(completeSaleBtn).toBeDisabled();

    await page.locator('aside').getByRole('button', { name: 'Exact' }).click();
    await expect(momoInput).toHaveValue('3,200');
    await expect(page.locator('aside')).toContainText('Balance / Change');
    await expect(page.locator('aside')).toContainText('UGX 0');

    await completeSaleBtn.click();
    await expect(page.getByRole('dialog')).toContainText('Receipt POS-1002');
    await expect(page.getByRole('dialog')).toContainText('Mobile Money (MTN MoMo)');
    await expect(page.getByRole('dialog')).toContainText('Amount Sent');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    // Failed/abandoned sale does not change inventory (Milk remains 34)
    await quickPicks.getByRole('button', { name: /Whole Fresh Milk \(500ml\)/ }).click();
    await cashInput.fill('100');
    await page.getByRole('button', { name: 'Clear Cart' }).click();
    await expect(
      quickPicks.getByRole('button', { name: /Whole Fresh Milk \(500ml\)/ })
    ).toContainText('34');

    // Verify depleting all stock of a Quick Pick (Sunseed Cooking Oil, 18 in stock) disables its Quick Pick button at 0 left
    const oilQuickPick = quickPicks.getByRole('button', {
      name: /Sunseed Cooking Oil \(1L\)/,
    });
    await expect(oilQuickPick).toContainText('18');
    await oilQuickPick.click();
    const oilQtyInput = page.locator('table').getByLabel('Quantity for Sunseed Cooking Oil (1L)');
    await oilQtyInput.fill('18');
    await expect(oilQuickPick).toContainText('0 left');
    await expect(oilQuickPick).toBeDisabled();
    await page.getByRole('button', { name: 'Mobile Money', exact: true }).click();
    await page.locator('aside').getByRole('button', { name: 'Exact' }).click();
    await completeSaleBtn.click();
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();
    await expect(oilQuickPick).toContainText('0 left');
    await expect(oilQuickPick).toBeDisabled();

    expect(errors).toEqual([]);
  });

  test('D. Receipts: sequential numbering, accurate details, tender labels & unclipped printable receipt layout', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah',
      managerEmail: 'sarah.rcpt@example.com',
      managerPhone: '0704000111',
      managerPin: '4729',
      storeName: 'Corner Shop',
      location: 'Bukoto Street',
      workers: [{ name: 'Peter Kato', pin: '3344' }],
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Corner Shop', 'Bukoto Street', 'Peter Kato', '3344');
    await openShiftIfNeeded(page);

    // Sale 1: Cash (2x Milk @ 3,200 = 6,400, tendered 10,000 -> change 3,600)
    const milkBtn = page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Whole Fresh Milk \(500ml\)/ });
    await milkBtn.click();
    await milkBtn.click();
    await page.locator('#desktop-cash-tendered').fill('10000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();

    const receiptDialog1 = page.getByRole('dialog');
    await expect(receiptDialog1).toContainText('POS-1001');
    await expect(receiptDialog1).toContainText('Corner Shop');
    await expect(receiptDialog1).toContainText('Bukoto Street');
    await expect(receiptDialog1).toContainText('Peter Kato');
    await expect(receiptDialog1).toContainText('Cash Tendered');
    await expect(receiptDialog1).toContainText('UGX 10,000');
    await expect(receiptDialog1).toContainText('UGX 3,600');
    expect(await receiptDialog1.innerText()).not.toContain('+256 700');

    const printableHtml = await page
      .locator('iframe[title="Printable Receipt"]')
      .getAttribute('srcdoc');
    expect(printableHtml).toBeTruthy();
    expect(printableHtml!).toContain('Receipt POS-1001');
    expect(printableHtml!).toContain('Cash Tendered');
    expect(printableHtml!).toContain('UGX 6,400');

    // Verify Print Receipt trigger fires cleanly
    await page.evaluate(() => {
      (window as unknown as { __printCalls: number }).__printCalls = 0;
      window.print = () => {
        (window as unknown as { __printCalls: number }).__printCalls += 1;
      };
      const iframe = document.querySelector(
        'iframe[title="Printable Receipt"]'
      ) as HTMLIFrameElement | null;
      if (iframe?.contentWindow) {
        iframe.contentWindow.print = () => {
          (window as unknown as { __printCalls: number }).__printCalls += 1;
        };
      }
    });
    await receiptDialog1.getByRole('button', { name: 'Print Receipt' }).click();
    const printCalls = await page.evaluate(
      () => (window as unknown as { __printCalls: number }).__printCalls
    );
    expect(printCalls).toBe(1);

    // Render printable receipt at 320px thermal paper width and check for horizontal clipping
    const printPage = await page.context().newPage();
    await printPage.setViewportSize({ width: 320, height: 600 });
    await printPage.setContent(printableHtml!);
    const layoutMetrics = await printPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      text: document.body.innerText,
    }));
    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.clientWidth);
    expect(layoutMetrics.text).toContain('CORNER SHOP');
    expect(layoutMetrics.text).toContain('POS-1001');
    expect(layoutMetrics.text).toContain('UGX 6,400');
    expect(layoutMetrics.text).toContain('UGX 3,600');
    await printPage.close();

    // Verify fallback @media print stylesheet reveals .print-only-sheet without clipping
    await page.emulateMedia({ media: 'print' });
    const printSheetMetrics = await page.evaluate(() => {
      const sheet = document.querySelector('.print-only-sheet') as HTMLElement | null;
      const root = document.querySelector('#root') as HTMLElement | null;
      return {
        sheetDisplay: sheet ? getComputedStyle(sheet).display : null,
        rootDisplay: root ? getComputedStyle(root).display : null,
        sheetWidth: sheet ? sheet.getBoundingClientRect().width : 0,
        scrollWidth: sheet ? sheet.scrollWidth : 0,
        clientWidth: sheet ? sheet.clientWidth : 0,
        sheetText: sheet ? sheet.innerText : '',
      };
    });
    expect(printSheetMetrics.sheetDisplay).toBe('block');
    expect(printSheetMetrics.rootDisplay).toBe('none');
    expect(printSheetMetrics.sheetWidth).toBeGreaterThan(200);
    expect(printSheetMetrics.scrollWidth).toBeLessThanOrEqual(printSheetMetrics.clientWidth);
    expect(printSheetMetrics.sheetText).toContain('POS-1001');
    await page.emulateMedia({ media: 'screen' });

    await receiptDialog1.getByRole('button', { name: 'New Sale' }).click();

    // Sale 2: Mobile Money -> sequential receipt POS-1002
    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .click();
    await page.getByRole('button', { name: 'Mobile Money', exact: true }).click();
    await page.locator('aside').getByRole('button', { name: 'Exact' }).click();
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();

    await expect(page.getByRole('dialog')).toContainText('POS-1002');
    await expect(page.getByRole('dialog')).toContainText('Amount Sent');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    // Receipts view displays newest first (POS-1002 above POS-1001)
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Receipts (2)' })
      .click();
    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('POS-1002');
    await expect(rows.nth(1)).toContainText('POS-1001');

    expect(errors).toEqual([]);
  });

  test('E. Staff attribution: separate accounts, My Receipts scoping, manager & assistant summaries without duplicate profiles', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah',
      managerEmail: 'sarah.attr@example.com',
      managerPhone: '0705000111',
      managerPin: '4729',
      storeName: 'Makindye Store',
      location: 'Makindye Hill',
      workers: [
        { name: 'Peter Kato', pin: '3344' },
        { name: 'Grace Akello', pin: '1122' },
      ],
      extraBranch: {
        name: 'Makindye West',
        location: 'Salaama Road',
        workers: [{ name: 'Moses Otim', pin: '6677' }],
      },
      assignAssistantName: 'Grace Akello',
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();

    // Cashier 1: Peter Kato completes 1 Bread sale (UGX 4,500 -> POS-1001)
    await loginAsWorker(page, 'Makindye Store', 'Makindye Hill', 'Peter Kato', '3344');
    await openShiftIfNeeded(page);
    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('POS-1001');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    await expect(
      page
        .getByRole('navigation', { name: 'Register sections' })
        .getByRole('button', { name: 'Receipts (1)' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).click();

    // Cashier 2 / Linked Assistant Manager: Grace Akello completes 1 Sugar sale (UGX 5,500 -> POS-1002)
    await loginAsWorker(page, 'Makindye Store', 'Makindye Hill', 'Grace Akello', '1122');
    await openShiftIfNeeded(page);
    await expect(page.getByRole('banner').getByText('Grace Akello (Assistant Mgr)')).toBeVisible();
    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Kinyara White Sugar \(1kg\)/ })
      .click();
    await page.getByRole('button', { name: 'Mobile Money', exact: true }).click();
    await page.locator('aside').getByRole('button', { name: 'Exact' }).click();
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('POS-1002');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    // Grace's Receipts shows ONLY POS-1002 (UGX 5,500), NOT Peter's sale
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Receipts (1)' })
      .click();
    await expect(page.getByRole('heading', { name: 'My Receipts' })).toBeVisible();
    const graceRows = page.locator('tbody tr');
    await expect(graceRows).toHaveCount(1);
    await expect(graceRows.nth(0)).toContainText('POS-1002');
    await expect(page.locator('main')).toContainText('UGX 5,500');

    // Switch to Assistant Store Dashboard -> Sales by Staff has exactly 2 rows (no duplicate Grace!)
    await page.getByRole('banner').getByRole('tab', { name: 'Store Dashboard' }).click();
    const staffTableRows = page
      .locator('section', { hasText: 'Sales by Staff (From Who)' })
      .locator('tbody tr');
    await expect(staffTableRows).toHaveCount(2);
    await expect(staffTableRows.nth(0)).toContainText('Grace Akello');
    await expect(staffTableRows.nth(0)).toContainText('UGX 5,500');
    await expect(staffTableRows.nth(1)).toContainText('Peter Kato');
    await expect(staffTableRows.nth(1)).toContainText('UGX 4,500');

    // Assistant Sales & Staff tab shows newest first (POS-1002 then POS-1001)
    await page
      .getByRole('navigation', { name: 'Assistant manager dashboard sections' })
      .getByRole('button', { name: 'Sales & Staff' })
      .click();
    const asstSalesRows = page.locator('tbody tr');
    await expect(asstSalesRows).toHaveCount(2);
    await expect(asstSalesRows.nth(0)).toContainText('POS-1002');
    await expect(asstSalesRows.nth(1)).toContainText('POS-1001');

    // Sign out -> Sign in as Manager and verify attribution & newest-first order
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'sarah.attr@example.com', 'Makindye Store', '4729');

    await expect(page.getByRole('button', { name: /Today's Revenue/i })).toContainText(
      'UGX 10,000'
    );
    await expect(page.getByRole('button', { name: /^Orders/i })).toContainText('2');

    await page.getByRole('button', { name: /Today's Revenue/i }).click();
    await expect(page.locator('text=Cash vs. Mobile Money split')).toBeVisible();
    await expect(page.locator('text=Items sold and staff attribution')).toBeVisible();
    const graceCards = page.locator('div.rounded-xl', { hasText: 'Grace Akello' }).filter({
      hasText: '1 sale',
    });
    await expect(graceCards).toHaveCount(1);
    const peterCards = page.locator('div.rounded-xl', { hasText: 'Peter Kato' }).filter({
      hasText: '1 sale',
    });
    await expect(peterCards).toHaveCount(1);

    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Sales' })
      .click();
    const mgrSalesRows = page.locator('tbody tr');
    await expect(mgrSalesRows).toHaveCount(2);
    await expect(mgrSalesRows.nth(0)).toContainText('POS-1002');
    await expect(mgrSalesRows.nth(1)).toContainText('POS-1001');

    expect(errors).toEqual([]);
  });

  test('G. Phase 3 Import from Excel: upload prompt, missing required-field check, disorganized column auto-arrangement & manual mapping', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // Phase 1
    await page.locator('#mgr-name').fill('Moses Mukasa');
    await page.locator('#mgr-email').fill('moses.excel@example.com');
    await page.locator('#mgr-phone').fill('0709112233');
    await page.locator('#mgr-pin').fill('2580');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Phase 2
    await page.locator('#unit-primary-name').fill('Mukasa Wholesale');
    await page.locator('#unit-primary-location').fill('Kikuubo Lane');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('30');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Phase 3: Select Cash + Import from Excel
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('radio', { name: /Import from Excel/i }).click();

    const excelPanel = page.getByLabel('Excel inventory import');
    await expect(excelPanel).toBeVisible();
    await expect(
      excelPanel.getByText('Insert your Excel or CSV product file')
    ).toBeVisible();

    // Continuing without inserting a file should block and prompt for file
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText('Insert your Excel or CSV product file to continue.')
    ).toBeVisible();

    const fileInput = page.getByLabel('Upload product spreadsheet');

    // 1) Incomplete spreadsheet missing Buying Price and Selling Price -> blocked
    const incompleteWb = XLSX.utils.book_new();
    const incompleteWs = XLSX.utils.aoa_to_sheet([
      ['Product Name', 'Stock Quantity'],
      ['Basmati Rice 5kg', 12],
    ]);
    XLSX.utils.book_append_sheet(incompleteWb, incompleteWs, 'Sheet1');
    const incompleteBuf = XLSX.write(incompleteWb, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;

    await fileInput.setInputFiles({
      name: 'missing-prices.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: incompleteBuf,
    });

    await expect(
      excelPanel.getByText(/Missing required fields: Buying Price, Selling Price/)
    ).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Checkout & launch setup' })).toBeVisible();

    // 2) Weird headers ("Field A".."Field D") -> manual column mapper fixes & arranges
    const customHeaderCsv = Buffer.from(
      'Col A,Col B,Col C,Col D\nMatooke Bunch,15000,20000,10\n',
      'utf8'
    );
    await fileInput.setInputFiles({
      name: 'custom-headers.csv',
      mimeType: 'text/csv',
      buffer: customHeaderCsv,
    });
    await expect(
      excelPanel.getByText(/Missing required fields:/i)
    ).toBeVisible();
    await excelPanel.locator('#map-name').selectOption('0');
    await excelPanel.locator('#map-costPrice').selectOption('1');
    await excelPanel.locator('#map-sellingPrice').selectOption('2');
    await excelPanel.locator('#map-stock').selectOption('3');
    await expect(
      excelPanel.getByText(/All required fields .* \(1 items/i)
    ).toBeVisible();

    // 3) Disorganized real .xlsx file: title banner row, blank row, scrambled synonym columns & formatted strings
    const disorganizedWb = XLSX.utils.book_new();
    const disorganizedWs = XLSX.utils.aoa_to_sheet([
      ['MUKASA WHOLESALE - INVENTORY SHEET'],
      [],
      ['Qty On Hand', 'Retail Rate', 'Department', 'Purchase Cost', 'Goods Name'],
      ['24 pcs', 'UGX 18,500', 'Grains', 'UGX 14,000', 'Basmati Rice (5kg)'],
      ['15', 'UGX 9,200', 'Beverages', '7,000/=', 'Roasted Coffee Beans (250g)'],
    ]);
    XLSX.utils.book_append_sheet(disorganizedWb, disorganizedWs, 'Inventory');
    const disorganizedBuf = XLSX.write(disorganizedWb, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;

    await fileInput.setInputFiles({
      name: 'disorganized-stock.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: disorganizedBuf,
    });

    await expect(
      excelPanel.getByText('All required fields found & auto-arranged (2 items)')
    ).toBeVisible();
    await expect(
      excelPanel.getByText('Reordered columns into standard system sequence')
    ).toBeVisible();
    await expect(excelPanel.getByRole('table')).toContainText('Basmati Rice (5kg)');
    await expect(excelPanel.getByRole('table')).toContainText('Roasted Coffee Beans (250g)');

    // Proceed cleanly through Email Verification & Cashier setup
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Verify email' })).toBeVisible();

    await page.getByRole('button', { name: 'Send code' }).click();
    const otpText = await page.locator('text=/\\d{3}-\\d{3}/').first().innerText();
    const otpMatch = otpText.match(/(\d{3})-(\d{3})/);
    const otp = `${otpMatch![1]}${otpMatch![2]}`;
    for (let i = 0; i < 6; i++) {
      await page.getByLabel(`Verification digit ${i + 1}`).fill(otp[i]);
    }
    await page.getByRole('button', { name: 'Verify', exact: true }).click();

    await page.getByLabel('Mukasa Wholesale cashier 1 full name').fill('David Ssemwogerere');
    await page.getByLabel('Mukasa Wholesale cashier 1 4-digit PIN').fill('6421');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Manager Inventory should have ONLY the imported arranged products (NOT demo Bread)
    await expect(page.getByRole('heading', { name: 'Mukasa Wholesale', level: 1 })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();

    const invTable = page.getByRole('table');
    await expect(invTable).toContainText('Basmati Rice (5kg)');
    await expect(invTable).toContainText('UGX 18,500');
    await expect(invTable).toContainText('24');
    await expect(invTable).toContainText('Roasted Coffee Beans (250g)');
    await expect(invTable).not.toContainText('Fresh Sliced Bread (500g)');

    // Verify Cashier can sell the arranged imported product immediately
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Mukasa Wholesale', 'Kikuubo Lane', 'David Ssemwogerere', '6421');
    await openShiftIfNeeded(page);
    const searchInput = page.getByLabel('Search products manually');
    await searchInput.fill('Basmati');
    await page.getByRole('button', { name: /Basmati Rice \(5kg\)/ }).click();
    await page.locator('#desktop-cash-tendered').fill('20000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('Receipt POS-1001');
    await expect(page.getByRole('dialog')).toContainText('UGX 18,500');
    await expect(page.getByRole('dialog')).toContainText('UGX 1,500');

    expect(errors).toEqual([]);
  });

  test('H. Existing manager Register New Store uses 3 sections (Store Information, Checkout & Launch, Staff Setup)', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // 1. Register initial store normally (full 5-step flow)
    await registerStoreViaUI(page, {
      managerName: 'Grace Nabwire',
      managerEmail: 'grace.owner@example.com',
      managerPhone: '0701122334',
      managerPin: '4920',
      storeName: 'Grace Primary',
      location: 'Kampala Road',
      workers: [{ name: 'Moses Ochieng', pin: '1357' }],
    });

    // 2. Click Register New Store from Manager Dashboard
    await page.getByRole('button', { name: 'Register New Store' }).click();

    // Must open directly at Step 1 of 3 · Store Information (skipping Section 1 Manager Details)
    await expect(page.getByText('Step 1 of 3 · Store Information')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Store information' })).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '3');
    await expect(page.locator('#mgr-name')).toHaveCount(0);

    // Fill Store 2 details
    await page.locator('#unit-primary-name').fill('Grace Uptown');
    await page.locator('#unit-primary-location').fill('Ntinda');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('35');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 2 of 3 · Checkout & Launch
    await expect(page.getByText('Step 2 of 3 · Checkout & Launch')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Checkout & launch setup' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Must jump directly to Step 3 of 3 · Staff Setup (skipping Section 4 Verify Email)
    await expect(page.getByText('Step 3 of 3 · Staff Setup')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lastly, your staff' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Verify email' })).toHaveCount(0);

    // Verify Back from Staff Setup returns directly to Checkout & Launch (Step 2 of 3)
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByText('Step 2 of 3 · Checkout & Launch')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Step 3 of 3 · Staff Setup')).toBeVisible();

    // Complete Staff Setup
    await page.getByLabel('Grace Uptown cashier 1 full name').fill('Sarah Namukasa');
    await page.getByLabel('Grace Uptown cashier 1 4-digit PIN').fill('2468');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Multi-store assistant manager prompt appears; skip both prompts to land on new store dashboard
    for (let i = 0; i < 2; i++) {
      const skipBtn = page.getByRole('dialog').getByRole('button', { name: /Skip/ });
      if (await skipBtn.isVisible().catch(() => false)) {
        await skipBtn.click();
      }
    }

    await expect(page.getByRole('heading', { name: 'Grace Uptown', level: 1 })).toBeVisible();
    const storeSwitcher = page.getByLabel('Switch store');
    await expect(storeSwitcher).toHaveCount(1);
    await expect(storeSwitcher).toBeVisible();
    await expect(page.getByRole('button', { name: 'Focus' })).toHaveCount(0);

    // Switch to "All Stores" to view combined totals across both stores
    await storeSwitcher.selectOption('all');
    await expect(page.getByRole('heading', { name: 'All Stores', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: /Today's Revenue/i })).toContainText('UGX 0');
    await expect(page.getByRole('button', { name: /Today's Profit/i })).toContainText('UGX 0');
    await expect(page.getByRole('button', { name: /^Orders/i })).toContainText('0');
    await expect(page.getByRole('button', { name: /^Low Stock/i })).toBeVisible();

    // Expanding Today's Revenue shows Cash vs. Mobile Money split
    await page.getByRole('button', { name: /Today's Revenue/i }).click();
    await expect(page.getByText('Cash vs. Mobile Money split', { exact: false })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('I. Manager Overview upgrades: Payment Breakdown by setup methods, Quick Actions, Profit & Expenses, Date Filter, Settings page (Theme/Font/Delete Store), & Worker Theme-only Settings', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'David Ssebaggala',
      managerEmail: 'david.overview@example.com',
      managerPhone: '0703556677',
      managerPin: '4826',
      storeName: 'Nakasero Shop',
      location: 'Nakasero Market',
      workers: [{ name: 'Moses Kato', pin: '2233' }],
    });

    // Single store: Multi-store Comparison is hidden & Reset sample data is NOT in footer
    await expect(page.getByRole('heading', { name: 'Breakdown by Branch' })).toHaveCount(0);
    await expect(page.locator('footer').getByRole('button', { name: 'Reset sample data' })).toHaveCount(0);

    // Ensure no excess empty scroll gap below Manager Dashboard footer
    const bottomScrollGap = await page.evaluate(() => {
      const footer = document.querySelector('footer');
      if (!footer) return 999;
      const footerBottomDoc = footer.getBoundingClientRect().bottom + window.scrollY;
      return Math.max(0, document.documentElement.scrollHeight - footerBottomDoc);
    });
    expect(bottomScrollGap).toBeLessThanOrEqual(48);

    // 1. Open Till / Sell -> complete Cash sale of 2x Fresh Sliced Bread (500g) (UGX 9,000 total, cost 6,800 -> profit 2,200)
    await page.getByRole('button', { name: 'Open Till / Sell' }).click();
    await expect(page.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
    await openShiftIfNeeded(page, '0');

    await page.getByLabel('Search products manually').fill('Fresh Sliced Bread');
    const breadItemBtn = page
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .first();
    await breadItemBtn.click();
    await breadItemBtn.click();
    await page.locator('#desktop-cash-tendered').fill('10000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('Receipt POS-1001');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    await page.getByRole('button', { name: 'Back to Dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Nakasero Shop', level: 1 })).toBeVisible();

    // Revenue = UGX 9,000, Profit = UGX 2,200, Payment Breakdown shows ONLY selected setup methods (Cash & Mobile Money, not Card/Credit)
    await expect(page.getByRole('button', { name: /Today's Revenue/i })).toContainText('UGX 9,000');
    await expect(page.getByRole('button', { name: /Today's Profit/i })).toContainText('UGX 2,200');
    const paymentBreakdownSection = page.getByRole('region', { name: 'Payment breakdown' });
    await expect(paymentBreakdownSection.getByRole('heading', { name: 'Payment Breakdown' })).toBeVisible();
    await expect(paymentBreakdownSection).toContainText('Expected Cash');
    await expect(paymentBreakdownSection).toContainText('Mobile Money');
    await expect(paymentBreakdownSection.getByText('Card', { exact: true })).toHaveCount(0);
    await expect(paymentBreakdownSection.getByText('Credit', { exact: true })).toHaveCount(0);
    await expect(paymentBreakdownSection).toContainText('UGX 9,000');

    // 2. Record Expense from Cash Drawer (UGX 1,000 boda) -> reduces Profit to UGX 1,200 and Expected Cash to UGX 8,000
    await page.getByRole('button', { name: 'Record Expense' }).click();
    const expenseDialog = page.getByRole('dialog', { name: 'Record Expense' });
    await expenseDialog.locator('input[type="text"]').fill('Boda delivery');
    await expenseDialog.locator('input[type="number"]').fill('1000');
    await expenseDialog.getByRole('button', { name: 'Cash Drawer' }).click();
    await expenseDialog.getByRole('button', { name: 'Save Expense' }).click();

    await expect(page.getByRole('button', { name: /Today's Profit/i })).toContainText('UGX 1,200');
    await expect(page.getByRole('button', { name: /Today's Profit/i })).toContainText('After UGX 1,000 expenses');
    await expect(paymentBreakdownSection).toContainText('UGX 8,000');

    // 3. Payment Breakdown drawer count reconciliation
    await paymentBreakdownSection.getByRole('button', { name: 'Count Drawer' }).click();
    await paymentBreakdownSection.locator('#counted-cash-input').fill('7500');
    await expect(paymentBreakdownSection.getByText('Short by UGX 500')).toBeVisible();
    await paymentBreakdownSection.locator('#counted-cash-input').fill('8000');
    await expect(paymentBreakdownSection.getByText('Drawer Balanced')).toBeVisible();

    // 4. + Add Stock Quick Action increases stock of Fresh Sliced Bread (started 28 - 2 sold = 26; + 7 = 33)
    await page.getByRole('button', { name: '+ Add Stock' }).click();
    const restockDialog = page.getByRole('dialog', { name: 'Add Stock' });
    await restockDialog.locator('input[type="number"]').fill('7');
    await restockDialog.getByRole('button', { name: 'Update Stock' }).click();

    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();
    const breadRow = page.locator('tbody tr', { hasText: 'Fresh Sliced Bread (500g)' });
    await expect(breadRow).toContainText('33');

    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Overview' })
      .click();

    // 5. Date Filter pills (Today / This Week / This Month)
    const dateFilter = page.getByRole('group', { name: 'Date range filter' });
    await dateFilter.getByRole('button', { name: 'This Week' }).click();
    await expect(page.getByRole('button', { name: /This Week's Revenue/i })).toContainText('UGX 9,000');
    await expect(page.getByRole('button', { name: /Week's Profit/i })).toContainText('UGX 1,200');
    await dateFilter.getByRole('button', { name: 'This Month' }).click();
    await expect(page.getByRole('button', { name: /This Month's Revenue/i })).toContainText('UGX 9,000');
    await dateFilter.getByRole('button', { name: 'Today' }).click();

    // 6. Smart AI Nudges in Floating AI Assistant
    await page.getByRole('button', { name: /^Open AI Management Assistant/ }).click();
    const aiDialog = page.getByRole('dialog', { name: 'AI Management Assistant' });
    await expect(aiDialog.getByText('Smart Nudges')).toBeVisible();
    await expect(aiDialog.getByText(/Audit today's cash drawer & net profit/i)).toBeVisible();
    await aiDialog.getByLabel('Close window').click();

    // 7. Settings page: Theme, Font Style, Accepted Payment Methods, Reset sample data & Delete Store
    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    const settingsPage = page.getByRole('region', { name: 'Manager settings' });
    await expect(settingsPage).toBeVisible();

    await settingsPage.getByRole('button', { name: 'Light', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
    await settingsPage.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

    await settingsPage.getByRole('button', { name: 'Inter', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.font)).toBe('inter');
    await settingsPage.getByRole('button', { name: 'DM Sans', exact: true }).click();

    // Toggling Card in Settings updates Payment Breakdown on Overview
    await settingsPage.getByRole('button', { name: 'Card', exact: true }).click();
    await expect(settingsPage.getByRole('button', { name: 'Reset sample data' })).toBeVisible();
    await settingsPage.getByRole('button', { name: /Back to Overview/ }).click();
    await expect(paymentBreakdownSection.getByText('Card', { exact: true })).toBeVisible();

    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    await settingsPage.getByRole('button', { name: 'Card', exact: true }).click();
    await settingsPage.getByRole('button', { name: /Back to Overview/ }).click();

    // 8. Register 2nd store -> Multi-store Breakdown shows Best Performing Store badge, then Delete Store removes 2nd store
    await page.getByRole('button', { name: 'Register New Store' }).click();
    await page.locator('#unit-primary-name').fill('Entebbe Branch');
    await page.locator('#unit-primary-location').fill('Entebbe Road');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('20');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Entebbe Branch cashier 1 full name').fill('Ruth Namazzi');
    await page.getByLabel('Entebbe Branch cashier 1 4-digit PIN').fill('7890');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    for (let i = 0; i < 2; i++) {
      const skipBtn = page.getByRole('dialog').getByRole('button', { name: /Skip/ });
      if (await skipBtn.isVisible().catch(() => false)) {
        await skipBtn.click();
      }
    }

    const breakdownHeading = page.getByRole('heading', { name: 'Breakdown by Branch' });
    await expect(breakdownHeading).toBeVisible();
    await expect(page.getByText('Best Performing Store')).toHaveCount(1);

    // Delete 2nd store via Manager Settings page
    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    await settingsPage.getByLabel('Select store to delete').selectOption({ label: 'Entebbe Branch' });
    await settingsPage.getByRole('button', { name: 'Delete Store' }).click();
    await settingsPage.getByRole('button', { name: 'Confirm Delete' }).click();

    await expect(page.getByRole('heading', { name: 'Nakasero Shop', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Breakdown by Branch' })).toHaveCount(0);

    // 9. Worker login -> bottom Settings shows Theme ONLY (no Font Style, no Reset sample data, no Delete Store)
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Nakasero Shop', 'Nakasero Market', 'Moses Kato', '2233');
    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    const workerAppearance = page.getByRole('region', { name: 'Appearance settings' });
    await expect(workerAppearance).toBeVisible();
    await expect(page.getByText('Font Style')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reset sample data' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete Store' })).toHaveCount(0);
    await workerAppearance.getByRole('button', { name: 'Midnight', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('midnight');
    await workerAppearance.getByRole('button', { name: 'Dark', exact: true }).click();

    expect(errors).toEqual([]);
  });

  test('J. Team tab (Change Assistant, no Supervisor/Make Assistant, workers by store, + Add New Worker modal) & Inventory tab (multi-store filter, Add Inventory store selector, store-specific Restock)', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // 1. Register Store 1 ("Alpha Market")
    await registerStoreViaUI(page, {
      managerName: 'Rachel Kiggundu',
      managerEmail: 'rachel.multi@example.com',
      managerPhone: '0704123456',
      managerPin: '5190',
      storeName: 'Alpha Market',
      location: 'Kololo',
      workers: [
        { name: 'Zebra Okello', pin: '1414' },
        { name: 'Abel Kato', pin: '2525' },
      ],
    });

    // Single store Inventory: store filter dropdown MUST NOT appear
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();
    await expect(page.getByLabel('Filter inventory by store')).toHaveCount(0);

    // Return to Overview to click Register New Store
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Overview' })
      .click();

    // 2. Register Store 2 ("Beta Groceries") -> 3-step Register New Store flow
    await page.getByRole('button', { name: 'Register New Store' }).click();
    await page.locator('#unit-primary-name').fill('Beta Groceries');
    await page.locator('#unit-primary-location').fill('Ntinda');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('25');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Beta Groceries cashier 1 full name').fill('Aaron Ssemakula');
    await page.getByLabel('Beta Groceries cashier 1 4-digit PIN').fill('3636');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Assign initial Assistant Managers via sequential per-store prompt (Alpha Market -> Zebra Okello, Beta Groceries -> Aaron Ssemakula)
    const step1Dialog = page.getByRole('dialog');
    await expect(step1Dialog).toContainText('Alpha Market');
    await step1Dialog.getByRole('button', { name: /Zebra Okello/ }).click();
    await step1Dialog.getByRole('button', { name: 'Confirm & Next' }).click();

    const step2Dialog = page.getByRole('dialog');
    await expect(step2Dialog).toContainText('Beta Groceries');
    await step2Dialog.getByRole('button', { name: /Aaron Ssemakula/ }).click();
    await step2Dialog.getByRole('button', { name: 'Finish Setup' }).click();

    // 3. TEAM TAB checks
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Team' })
      .click();

    // No "Supervisor" text anywhere, and no "Make Assistant" / "Make Asst" buttons
    await expect(page.locator('main')).not.toContainText(/supervisor/i);
    await expect(page.getByRole('button', { name: /Make Asst|Make Assistant/i })).toHaveCount(0);

    // Assistant managers each have a "Change" option; click Change on Alpha Market -> swap from Zebra Okello to Abel Kato
    const changeAlphaBtn = page.getByRole('button', {
      name: 'Change assistant manager for Alpha Market',
    });
    await expect(changeAlphaBtn).toBeVisible();
    await changeAlphaBtn.click();

    const changeAsstDialog = page.getByRole('dialog');
    await expect(changeAsstDialog).toContainText('Change Assistant Manager · Alpha Market');
    await expect(changeAsstDialog).not.toContainText(/supervisor/i);
    await changeAsstDialog.locator('select').selectOption({ label: 'Abel Kato (Cashier)' });
    await changeAsstDialog.getByRole('button', { name: 'Save Assistant Managers' }).click();
    await expect(changeAsstDialog).toHaveCount(0);

    // Alpha Market assistant updated to Abel Kato while Beta Groceries kept Aaron Ssemakula
    const asstSection = page.locator('div.rounded-2xl', { hasText: 'Assistant Managers by Store' });
    await expect(asstSection).toContainText('Abel Kato');
    await expect(asstSection).toContainText('Aaron Ssemakula');

    // Workers are arranged strictly by store (Alpha Market group vs Beta Groceries group, not alphabetized across stores)
    const workerGroups = page.locator('section[aria-label^="Workers at "]');
    await expect(workerGroups).toHaveCount(2);
    const alphaWorkersGroup = page.locator('section[aria-label="Workers at Alpha Market"]');
    const betaWorkersGroup = page.locator('section[aria-label="Workers at Beta Groceries"]');
    await expect(alphaWorkersGroup).toContainText('Zebra Okello');
    await expect(alphaWorkersGroup).toContainText('Abel Kato');
    await expect(alphaWorkersGroup).not.toContainText('Aaron Ssemakula');
    await expect(betaWorkersGroup).toContainText('Aaron Ssemakula');
    await expect(betaWorkersGroup).not.toContainText('Abel Kato');

    // White "+ Add New Worker" button opens modal with Select Supermarket dropdown
    const addWorkerBtn = page.getByRole('button', { name: /Add New Worker/i });
    await expect(addWorkerBtn).toBeVisible();
    await addWorkerBtn.click();

    const addWorkerDialog = page.getByRole('dialog', { name: 'Add New Worker' });
    await expect(addWorkerDialog).toBeVisible();
    await addWorkerDialog.locator('#worker-fullname').fill('Brian Mugisha');
    const workerStoreSelect = addWorkerDialog.locator('#worker-store');
    await expect(workerStoreSelect).toBeVisible();
    await workerStoreSelect.selectOption({ label: 'Beta Groceries' });
    await addWorkerDialog.locator('#worker-pin').fill('4848');
    await addWorkerDialog.getByRole('button', { name: 'Add Worker', exact: true }).click();

    // Brian Mugisha appears inside Beta Groceries worker group only
    await expect(betaWorkersGroup).toContainText('Brian Mugisha');
    await expect(alphaWorkersGroup).not.toContainText('Brian Mugisha');

    // 4. INVENTORY TAB checks (multi-store)
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();

    // Filter dropdown is present and defaults to "All Stores (2)"
    const invFilter = page.getByLabel('Filter inventory by store');
    await expect(invFilter).toBeVisible();
    await expect(invFilter).toHaveValue('all');

    // "+ Add Product" popup has Select Store dropdown -> add "Ntinda Exclusive Honey (500g)" strictly to Beta Groceries
    await page.getByRole('button', { name: '+ Add Product' }).click();
    const addProdDialog = page.getByRole('dialog', { name: 'Add Product' });
    await expect(addProdDialog).toBeVisible();
    await addProdDialog.locator('#prod-store').selectOption({ label: 'Beta Groceries' });
    await addProdDialog.locator('#prod-name').fill('Ntinda Exclusive Honey (500g)');
    await addProdDialog.locator('#prod-category').fill('Pantry');
    await addProdDialog.locator('#prod-cost').fill('8000');
    await addProdDialog.locator('#prod-sell').fill('12000');
    await addProdDialog.locator('#prod-initial-stock').fill('15');
    await addProdDialog.getByRole('button', { name: 'Save Product' }).click();

    // Verify in All Stores view: Beta Groceries has 15 while Alpha Market has "—"
    const honeyRow = page.locator('tbody tr', { hasText: 'Ntinda Exclusive Honey (500g)' });
    await expect(honeyRow).toBeVisible();
    await expect(honeyRow).toContainText('15');
    await expect(honeyRow).toContainText('—');

    // Filter Inventory specifically to Alpha Market -> Ntinda Exclusive Honey does NOT belong to Alpha Market
    await invFilter.selectOption({ label: 'Alpha Market' });
    await expect(page.locator('tbody tr', { hasText: 'Ntinda Exclusive Honey (500g)' })).toHaveCount(0);

    // Filter Inventory specifically to Beta Groceries -> Ntinda Exclusive Honey is shown with stock 15
    await invFilter.selectOption({ label: 'Beta Groceries' });
    await expect(page.locator('tbody tr', { hasText: 'Ntinda Exclusive Honey (500g)' })).toContainText('15');

    // Return to All Stores and click + Restock specifically on Beta Groceries for Fresh Sliced Bread (500g)
    await invFilter.selectOption('all');
    const restockBetaBreadBtn = page.getByRole('button', {
      name: 'Restock Fresh Sliced Bread (500g) at Beta Groceries',
    });
    await restockBetaBreadBtn.click();

    const restockDialog = page.getByRole('dialog', { name: /Restock/ });
    await expect(restockDialog).toContainText('Store: Beta Groceries');
    await expect(restockDialog).toContainText('Current: 28');
    await restockDialog.locator('#restock-qty').fill('12');
    await restockDialog.getByRole('button', { name: 'Confirm' }).click();

    // Verify Beta Groceries bread stock rose 28 -> 40 while Alpha Market remained 28
    const breadRow = page.locator('tbody tr', { hasText: 'Fresh Sliced Bread (500g)' });
    const alphaCell = breadRow.locator('td').nth(4);
    const betaCell = breadRow.locator('td').nth(5);
    await expect(alphaCell).toContainText('28');
    await expect(betaCell).toContainText('40');

    expect(errors).toEqual([]);
  });

  test('K. Sales History timeline: multi-store filter, Today to 3 days back expanded, Google Photos-style Year/Month/Day/Time archive drilldown & Receipt Day/Date/Time', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // Register Store 1 and Store 2
    await registerStoreViaUI(page, {
      managerName: 'Sarah Kigozi',
      managerEmail: 'sarah.timeline@example.com',
      managerPhone: '0705889900',
      managerPin: '4910',
      storeName: 'Central Depot',
      location: 'Kampala Central',
      workers: [{ name: 'Moses Kato', pin: '1212' }],
    });

    await page.getByRole('button', { name: 'Register New Store' }).click();
    await page.locator('#unit-primary-name').fill('West Annex');
    await page.locator('#unit-primary-location').fill('Entebbe');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('20');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('West Annex cashier 1 full name').fill('Brenda Namono');
    await page.getByLabel('West Annex cashier 1 4-digit PIN').fill('2323');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    for (let i = 0; i < 2; i++) {
      const skipBtn = page.getByRole('dialog').getByRole('button', { name: /Skip/ });
      if (await skipBtn.isVisible().catch(() => false)) {
        await skipBtn.click();
      }
    }

    // Complete 1 live sale via Open Till / Sell to verify ReceiptModal shows Day & Date + Time
    await page.getByRole('button', { name: 'Open Till / Sell' }).click();
    await openShiftIfNeeded(page, '0');
    await page.getByLabel('Search products manually').fill('Fresh Sliced Bread');
    await page.getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ }).first().click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();

    const receiptModal = page.getByRole('dialog');
    await expect(receiptModal).toContainText('Day & Date');
    await expect(receiptModal).toContainText('Time');
    await expect(receiptModal).toContainText(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun),/);
    await receiptModal.getByRole('button', { name: 'New Sale' }).click();
    await page.getByRole('button', { name: 'Back to Dashboard' }).click();

    // Seed multi-day historical receipts (Yesterday, 2 days ago, 3 days ago, Last Week, Last Month, Last Year) across both stores
    const nowInfo = await page.evaluate(() => {
      const raw = localStorage.getItem('pos_multi_store_state_v3');
      if (!raw) throw new Error('Missing persisted store state');
      const state = JSON.parse(raw);

      const now = new Date();
      const mkIso = (daysAgo: number, hour: number, minute: number) => {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute, 0, 0);
        return d.toISOString();
      };
      const prevMonthAnchor = new Date(now.getFullYear(), now.getMonth() - 1, 12, 14, 20, 0, 0);
      const lastYearNum = now.getFullYear() - 1;
      const lastYearLateIso = new Date(lastYearNum, 10, 18, 16, 40, 0, 0).toISOString(); // Nov 18 4:40 PM
      const lastYearEarlyIso = new Date(lastYearNum, 10, 18, 9, 15, 0, 0).toISOString(); // Nov 18 9:15 AM
      const lastYearMidIso = new Date(lastYearNum, 6, 10, 11, 5, 0, 0).toISOString(); // Jul 10

      const central = state.stores.find((s: { storeConfig: { storeName: string } }) => s.storeConfig.storeName === 'Central Depot');
      const west = state.stores.find((s: { storeConfig: { storeName: string } }) => s.storeConfig.storeName === 'West Annex');

      const buildSale = (
        store: typeof central,
        receiptNumber: string,
        createdAt: string,
        itemName: string,
        amount: number
      ) => ({
        id: `hist-${receiptNumber}`,
        receiptNumber,
        branchId: store.branches[0].id,
        branchName: store.branches[0].name,
        workerId: store.workers[0].id,
        workerName: store.workers[0].fullName,
        items: [
          {
            productId: store.products[0].id,
            name: itemName,
            quantity: 1,
            unitPrice: amount,
            subtotal: amount,
          },
        ],
        totalAmount: amount,
        paymentMethod: 'Cash',
        amountTendered: amount,
        changeDue: 0,
        createdAt,
      });

      central.sales.push(
        buildSale(central, 'POS-0998', mkIso(1, 15, 30), 'Yesterday Tea', 6000),
        buildSale(central, 'POS-0997', mkIso(2, 11, 10), 'Two Days Back Sugar', 5500),
        buildSale(central, 'POS-0996', mkIso(3, 10, 5), 'Three Days Back Flour', 7000),
        buildSale(central, 'POS-0990', mkIso(7, 13, 45), 'Last Week Rice', 12000),
        buildSale(central, 'POS-0985', prevMonthAnchor.toISOString(), 'Last Month Oil', 18000),
        buildSale(central, 'POS-0912', lastYearLateIso, 'Last Year Afternoon Coffee', 15000),
        buildSale(central, 'POS-0911', lastYearEarlyIso, 'Last Year Morning Bread', 4500),
        buildSale(central, 'POS-0905', lastYearMidIso, 'Last Year July Salt', 2000)
      );

      west.sales.push(
        buildSale(west, 'POS-2001', mkIso(1, 17, 0), 'West Yesterday Milk', 4000)
      );

      localStorage.setItem('pos_multi_store_state_v3', JSON.stringify(state));

      const prevMonthLabel = prevMonthAnchor.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
      return { lastYearNum, prevMonthLabel };
    });

    await page.reload();
    await loginAsManager(page, 'sarah.timeline@example.com', 'Central Depot', '4910');

    // Open Manager Sales tab
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Sales' })
      .click();

    // Multi-store store filter defaults to All Stores
    const storeFilter = page.getByLabel('Filter by store');
    await expect(storeFilter).toBeVisible();
    await expect(storeFilter).toHaveValue('all');

    // Current day & 3 days back are displayed directly; older sales (>3 days) are grouped in Earlier History
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Yesterday' })).toBeVisible();
    await expect(main).toContainText('2 days ago');
    await expect(main).toContainText('3 days ago');
    await expect(main).toContainText('West Yesterday Milk');

    // Older items are NOT dumped at root, instead grouped in Earlier History
    await expect(main).not.toContainText('Last Year Afternoon Coffee');
    const earlierSection = page.getByRole('region', { name: 'Earlier sales history' });
    await expect(earlierSection).toBeVisible();
    await expect(earlierSection).toContainText('Last Week');
    await expect(earlierSection).toContainText('Last Month');
    await expect(earlierSection).toContainText(`${nowInfo.lastYearNum} · Last Year`);

    // Filter by store -> selecting West Annex shows ONLY West Yesterday Milk and hides Central Depot's archive
    await storeFilter.selectOption({ label: 'West Annex' });
    await expect(main).toContainText('West Yesterday Milk');
    await expect(main).not.toContainText('Yesterday Tea');
    await expect(earlierSection).toHaveCount(0);

    // Switch back to All Stores
    await storeFilter.selectOption('all');
    await expect(earlierSection).toBeVisible();

    // Quick drill into Last Week -> Days -> Receipts
    await earlierSection.getByRole('button', { name: /Last Week/ }).click();
    const archiveNav = page.getByRole('navigation', { name: 'Sales archive navigation' });
    await expect(archiveNav).toContainText('Last Week');
    await main.locator('button', { hasText: /1 receipt/ }).first().click();
    await expect(main).toContainText('Last Week Rice');
    await archiveNav.getByRole('button', { name: 'All Days' }).click();

    // Google Photos-style drilldown: Year -> Month -> Day -> Receipts ordered by timestamp!
    await earlierSection
      .getByRole('button', { name: new RegExp(`${nowInfo.lastYearNum} · Last Year`) })
      .click();
    await expect(archiveNav).toContainText(`${nowInfo.lastYearNum} · Last Year`);
    await expect(main).toContainText('November');
    await expect(main).toContainText('July');

    // Click November -> select Nov 18 -> verify 4:40 PM (POS-0912) is above 9:15 AM (POS-0911)
    await main.getByRole('button', { name: /November/ }).click();
    await expect(archiveNav).toContainText('November');
    await main.getByRole('button', { name: /Nov 18/ }).click();
    await expect(archiveNav).toContainText('Nov 18');

    const nov18Rows = page.locator('tbody tr');
    await expect(nov18Rows).toHaveCount(2);
    await expect(nov18Rows.nth(0)).toContainText('POS-0912');
    await expect(nov18Rows.nth(0)).toContainText('Last Year Afternoon Coffee');
    await expect(nov18Rows.nth(1)).toContainText('POS-0911');
    await expect(nov18Rows.nth(1)).toContainText('Last Year Morning Bread');

    // Click row to open ReceiptModal and verify full Day & Date + Time are displayed
    await nov18Rows.nth(0).click();
    const archivedReceiptDialog = page.getByRole('dialog');
    await expect(archivedReceiptDialog).toContainText('Receipt POS-0912');
    await expect(archivedReceiptDialog).toContainText('Day & Date');
    await expect(archivedReceiptDialog).toContainText(`Nov 18, ${nowInfo.lastYearNum}`);
    await expect(archivedReceiptDialog).toContainText('Time');
    await archivedReceiptDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Navigate back via breadcrumb to All Days
    await archiveNav.getByRole('button', { name: 'All Days' }).click();
    await expect(main.getByRole('heading', { name: 'Today' })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('L. M&A tab: date filter defaults to Today, Log Expense & Net Profit KPIs, Payment Channels share bars, and Slow-Moving / Dead Stock', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'David Ssewanyana',
      managerEmail: 'david.ma@example.com',
      managerPhone: '0703445566',
      managerPin: '6161',
      storeName: 'Kampala Central Store',
      location: 'Kampala Road',
      workers: [{ name: 'Grace Nambi', pin: '2424' }],
    });

    // Seed a historical sale from 15 days ago while leaving Today with 0 orders
    await page.evaluate(() => {
      const raw = localStorage.getItem('pos_multi_store_state_v3');
      if (!raw) throw new Error('Missing persisted store state');
      const state = JSON.parse(raw);
      const store = state.stores.find(
        (s: { storeConfig: { storeName: string } }) =>
          s.storeConfig.storeName === 'Kampala Central Store'
      );
      if (!store) throw new Error('Kampala Central Store not found');
      const fifteenDaysAgo = new Date();
      fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
      fifteenDaysAgo.setHours(14, 15, 0, 0);

      // Pick first product (Fresh Sliced Bread) so costPrice & category match catalog
      const prod = store.products[0];
      const qty = 2;
      const subtotal = prod.sellingPrice * qty;

      store.sales.push({
        id: 'hist-ma-15d',
        receiptNumber: 'POS-7701',
        branchId: store.branches[0].id,
        branchName: store.branches[0].name,
        workerId: store.workers[0].id,
        workerName: store.workers[0].fullName,
        items: [
          {
            productId: prod.id,
            name: prod.name,
            quantity: qty,
            unitPrice: prod.sellingPrice,
            subtotal,
          },
        ],
        totalAmount: subtotal,
        paymentMethod: 'Mobile Money',
        mobileMoneyProvider: 'MTN MoMo',
        amountTendered: subtotal,
        changeDue: 0,
        createdAt: fifteenDaysAgo.toISOString(),
      });

      localStorage.setItem('pos_multi_store_state_v3', JSON.stringify(state));
    });

    await page.reload();
    await loginAsManager(page, 'david.ma@example.com', 'Kampala Central Store', '6161');

    // Open M&A tab
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'M&A' })
      .click();

    const main = page.locator('main');

    // 1. Removals verified: no "Cash & Books Audit" card, no "Leading today" text
    await expect(main).not.toContainText('Cash & Books Audit');
    await expect(main).not.toContainText('Leading today');

    // 2. Date filter defaults to Today & avoids leaking 15-day-old seed orders into Today
    const dateFilter = page.getByRole('group', { name: 'Analysis date filter' });
    await expect(dateFilter).toBeVisible();
    await expect(dateFilter.getByRole('button', { name: 'Today' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    await expect(main).toContainText('Total Revenue');
    await expect(main).toContainText('UGX 0 · 0 sales · 1 store');
    await expect(main).toContainText('Net Profit');
    await expect(main).toContainText('No category sales in today.');
    await expect(main).toContainText('No staff sales in today.');

    // 3. Record an operational expense (UGX 2,000) via Overview's single canonical Record Expense flow, then inspect M&A KPIs
    await expect(main.getByRole('button', { name: 'Log Expense' })).toHaveCount(0);
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Overview' })
      .click();
    await page.getByRole('button', { name: 'Record Expense' }).click();
    const expenseDialog = page.getByRole('dialog', { name: 'Record Expense' });
    await expect(expenseDialog).toBeVisible();
    await expenseDialog.getByRole('button', { name: 'Utilities / Yaka' }).click();
    await expenseDialog.locator('input[type="text"]').fill('Shop Yaka unit');
    await expenseDialog.locator('input[type="number"]').fill('2000');
    await expenseDialog.getByRole('button', { name: 'Save Expense' }).click();
    await expect(expenseDialog).toHaveCount(0);

    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'M&A' })
      .click();

    await expect(main).toContainText('UGX 2,000');
    await expect(main).toContainText('1 entry · Today');
    await expect(main).toContainText('UGX -2,000');

    // 4. Switch to 30 Days -> historical sale (2 x 4,500 = UGX 9,000, cost 2 x 3,400 = 6,800, gross profit 2,200, net profit 2,200 - 2,000 = UGX 200)
    await dateFilter.getByRole('button', { name: '30 Days' }).click();
    await expect(dateFilter.getByRole('button', { name: '30 Days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(main).toContainText('UGX 9,000 · 1 sale · 1 store');
    await expect(main).toContainText('UGX 200');
    await expect(main).toContainText('2% net margin');

    // Payment Channels card shows 100% share & horizontal progress bar for MTN MoMo
    await expect(main).toContainText('Payment Channels (30 Days)');
    await expect(page.getByLabel('MTN MoMo share 100%')).toBeVisible();
    await expect(page.getByLabel('Cash share 0%')).toBeVisible();
    await expect(page.getByLabel('Bank Card share 0%')).toBeVisible();

    // Top Categories & Staff Performance show 30-day data
    await expect(main).toContainText('Bakery');
    await expect(main).toContainText('Grace Nambi');

    // Slow-Moving / Dead Stock card shows unsold items with remaining qty and tied-up value
    const slowCard = page.getByRole('region', { name: 'Slow-Moving / Dead Stock' });
    await expect(slowCard).toBeVisible();
    await expect(slowCard).toContainText('0 sold');
    await expect(slowCard).toContainText('left');

    // 5. Audit button still opens full Store Audit page & returns cleanly
    await main.getByRole('button', { name: 'Audit', exact: true }).click();
    await expect(main).toContainText('Kampala Central Store — Full Audit');
    await main.getByRole('button', { name: /Back to M&A/ }).click();
    await expect(dateFilter).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('M. Redesigned Manager Settings: centered layout, store profile & receipt rules, VAT/low-stock rules, manager email/PIN security, visual theme previews & Delete modal', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Grace Namutebi',
      managerEmail: 'grace.settings@example.com',
      managerPhone: '0709112233',
      managerPin: '4141',
      storeName: 'Downtown Supermarket',
      location: 'Kampala Road',
      workers: [{ name: 'Ivan Kato', pin: '1212' }],
    });

    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    const settingsPage = page.getByRole('region', { name: 'Manager settings' });
    await expect(settingsPage).toBeVisible();

    // Header & global active store switcher
    await expect(settingsPage).toContainText(
      'Manage your stores, account security, checkout rules, and appearance'
    );
    const activeStoreSelect = settingsPage.getByLabel('Active store for settings');
    await expect(activeStoreSelect).toBeVisible();

    // Card 1: Store Profile & Receipt Setup
    await settingsPage.locator('#settings-store-name').fill('Downtown Supermart');
    await settingsPage.locator('#settings-store-phone').fill('+256 772 998877');
    await settingsPage.locator('#settings-store-location').fill('Plot 42 Jinja Road');
    await settingsPage
      .locator('#settings-receipt-footer')
      .fill('Thanks for choosing Downtown Supermart!');
    await settingsPage.getByRole('button', { name: 'Save Store Details' }).click();
    await expect(settingsPage).toContainText('Store details & receipt settings saved');

    // Card 2: Checkout, Tax & Inventory Rules
    await settingsPage.locator('#settings-daily-target').fill('250000');
    await settingsPage.locator('#settings-low-stock-threshold').fill('12');
    await settingsPage.getByRole('switch', { name: 'Enable VAT or Sales Tax' }).click();
    await expect(settingsPage.locator('#settings-vat-rate')).toBeVisible();
    await expect(settingsPage.locator('#settings-vat-rate')).toHaveValue('18');
    await settingsPage.getByRole('button', { name: 'Save Checkout Rules' }).click();
    await expect(settingsPage).toContainText('Checkout, tax & inventory rules saved');

    // Card 3: Manager Account & Security (Email, Override PIN with eye toggle, Cashier Permissions)
    await settingsPage.locator('#settings-manager-email').fill('grace.updated@example.com');
    await settingsPage.getByRole('button', { name: 'Update Email' }).click();
    await expect(settingsPage).toContainText('Manager email updated');

    const pinInput = settingsPage.locator('#settings-manager-pin');
    await expect(pinInput).toHaveAttribute('type', 'password');
    await settingsPage.getByRole('button', { name: 'Show override PIN' }).click();
    await expect(pinInput).toHaveAttribute('type', 'text');
    await pinInput.fill('7373');
    await settingsPage.getByRole('button', { name: 'Update PIN' }).click();
    await expect(settingsPage).toContainText('Override PIN updated');

    // Cashier discounts & void-PIN toggle were removed (voids/refunds always require PIN); verify note & Camera Scanner toggle
    await expect(
      settingsPage.getByRole('switch', { name: 'Allow cashiers to apply item discounts' })
    ).toHaveCount(0);
    await expect(
      settingsPage.getByRole('switch', { name: 'Require manager PIN to void a sale' })
    ).toHaveCount(0);
    await expect(settingsPage).toContainText(
      'Voids and refunds always require a manager or assistant manager PIN.'
    );
    const cameraScannerSwitch = settingsPage.getByRole('switch', {
      name: 'Enable camera barcode scanner',
    });
    await expect(cameraScannerSwitch).toHaveAttribute('aria-checked', 'true');
    await cameraScannerSwitch.click();
    await expect(cameraScannerSwitch).toHaveAttribute('aria-checked', 'false');
    await cameraScannerSwitch.click();
    await expect(cameraScannerSwitch).toHaveAttribute('aria-checked', 'true');

    const readerSwitch = settingsPage.getByRole('switch', {
      name: 'Enable USB and Bluetooth barcode reader',
    });
    await expect(readerSwitch).toHaveAttribute('aria-checked', 'true');

    // Card 4: Appearance visual theme cards + font family pills
    await settingsPage.getByRole('button', { name: 'Midnight', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('midnight');
    await settingsPage.getByRole('button', { name: 'Dark', exact: true }).click();
    await settingsPage.getByRole('button', { name: 'Poppins', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.font)).toBe('poppins');
    await settingsPage.getByRole('button', { name: 'DM Sans', exact: true }).click();

    // Card 5: Delete Store confirmation modal opens cleanly and cancels safely
    await settingsPage.getByRole('button', { name: 'Delete Store' }).click();
    const deleteDialog = page.getByRole('dialog', { name: 'Delete Store' });
    await expect(deleteDialog).toBeVisible();
    await expect(deleteDialog).toContainText('Downtown Supermart');
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(deleteDialog).toHaveCount(0);

    // Back to Overview -> renamed store visible -> Open Till & complete sale to verify custom footer + VAT on receipt!
    await settingsPage.getByRole('button', { name: /Back to Overview/ }).click();
    await expect(page.getByRole('heading', { name: 'Downtown Supermart', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: 'Open Till / Sell' }).click();
    await openShiftIfNeeded(page, '0');
    await page.getByLabel('Search products manually').fill('Fresh Sliced Bread');
    await page.getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ }).first().click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();

    const receiptDialog = page.getByRole('dialog');
    await expect(receiptDialog).toContainText('Downtown Supermart');
    await expect(receiptDialog).toContainText('Plot 42 Jinja Road');
    await expect(receiptDialog).toContainText('Tel: +256 772 998877');
    await expect(receiptDialog).toContainText('VAT Incl. (18%)');
    await expect(receiptDialog).toContainText('Thanks for choosing Downtown Supermart!');
    await receiptDialog.getByRole('button', { name: 'New Sale' }).click();
    await page.getByRole('button', { name: 'Back to Dashboard' }).click();

    // Sign Out -> verify re-login succeeds with NEW manager email & NEW PIN 7373!
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'grace.updated@example.com', 'Downtown Supermart', '7373');
    await expect(page.getByRole('heading', { name: 'Downtown Supermart', level: 1 })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('N. Shift gate, opening float, Close Shift with denominations & Assistant Manager shift review', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah Nakato',
      managerEmail: 'sarah.shift@example.com',
      managerPhone: '0707112233',
      managerPin: '4949',
      storeName: 'Shift Fresh Mart',
      location: 'Ntinda',
      workers: [
        { name: 'Peter Kato', pin: '3344' },
        { name: 'Grace Akello', pin: '1122' },
      ],
      extraBranch: {
        name: 'Shift Annex',
        location: 'Bukoto',
        workers: [{ name: 'Ivan Otim', pin: '5566' }],
      },
      assignAssistantName: 'Grace Akello',
      assistantContact: 'grace.shift@example.com',
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Shift Fresh Mart', 'Ntinda', 'Peter Kato', '3344');

    // Shift gate blocks checkout before opening shift (single Open Shift banner CTA, disabled Complete Sale button)
    await expect(
      page.getByRole('button', { name: /Open Shift to Start Selling/i })
    ).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: /Open Shift to Start Selling/i })
    ).toBeVisible();
    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await expect(page.getByRole('button', { name: 'Complete Sale & Show Receipt' })).toBeDisabled();

    // Open Shift with UGX 50,000 float
    await openShiftIfNeeded(page, '50000');
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('POS-1001');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    // Navigate to Shift tab -> verify Cash Drop system is removed & Close Shift with denominations
    await page.getByRole('navigation', { name: 'Register sections' }).getByRole('button', { name: 'Shift' }).click();
    await expect(page.getByRole('heading', { name: /Register Shift & Cash Drawer/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cash Drop / Petty Cash' })).toHaveCount(0);

    // Expected cash = 50,000 (float) + 4,500 (sale) = 54,500
    await expect(page.locator('main')).toContainText('UGX 54,500');

    // Close Shift with 1x 50k + 4,500 coins = 54,500 -> Balanced
    await page.getByRole('button', { name: 'Close Shift' }).click();
    const closeDialog = page.getByRole('dialog');
    await closeDialog.locator('#denom-n50000').fill('1');
    await closeDialog.locator('#denom-coins').fill('4500');
    await expect(closeDialog).toContainText('Balanced (0)');
    await closeDialog.locator('#close-shift-note').fill('Drawer balanced cleanly');
    await closeDialog.getByRole('button', { name: 'Confirm & Close Shift' }).click();

    // Shift Report opens cleanly
    const reportDialog = page.getByRole('dialog');
    await expect(reportDialog).toContainText('Shift Cash-Up Report');
    await expect(reportDialog).toContainText('Variance0 (Balanced)');
    await reportDialog.getByRole('button', { name: 'Done' }).click();

    // Assistant Manager signs in and reviews closed shift
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'grace.shift@example.com', 'Shift Fresh Mart', '1122');
    await page
      .getByRole('navigation', { name: 'Assistant manager dashboard sections' })
      .getByRole('button', { name: 'Cash & Credit' })
      .click();
    await expect(page.locator('main')).toContainText('Peter Kato');
    await expect(page.locator('main')).toContainText('Closed');
    await page.getByRole('button', { name: 'Mark Reviewed' }).click();
    await expect(page.locator('main')).toContainText('Reviewed');

    expect(errors).toEqual([]);
  });

  test('O. Void & Refund PIN enforcement: cashier self-approval blocked, Manager PIN approves full void, Send for Approval -> Asst Manager approves partial refund', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Sarah Nakato',
      managerEmail: 'sarah.void@example.com',
      managerPhone: '0707223344',
      managerPin: '4729',
      storeName: 'Void Check Store',
      location: 'Kampala Central',
      workers: [
        { name: 'Peter Kato', pin: '3344' },
        { name: 'Grace Akello', pin: '1122' },
      ],
      extraBranch: {
        name: 'Void West',
        location: 'Wandegeya',
        workers: [{ name: 'Moses Otim', pin: '6677' }],
      },
      assignAssistantName: 'Grace Akello',
      assistantContact: 'grace.void@example.com',
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Void Check Store', 'Kampala Central', 'Peter Kato', '3344');
    await openShiftIfNeeded(page, '20000');

    // Ring up Sale 1 (Bread x2 = 9,000) and Sale 2 (Eggs x2 = 29,000)
    const breadPick = page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ });
    await expect(breadPick).toContainText('28');
    await breadPick.click();
    await breadPick.click();
    await page.locator('#desktop-cash-tendered').fill('10000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    await page.getByLabel('Search products manually').fill('Farm Fresh Eggs');
    await page.getByRole('button', { name: /Farm Fresh Eggs \(Tray of 30\)/ }).click();
    await page.locator('table').getByLabel('Increase Farm Fresh Eggs (Tray of 30) quantity').click();
    await page.locator('#desktop-cash-tendered').fill('30000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();

    // Open Receipts tab
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Receipts (2)' })
      .click();

    // 1. Cashier attempts to self-approve void on POS-1001 with Cashier PIN 3344 -> blocked; Manager PIN 4729 approves!
    const pos1001Row = page.locator('tbody tr', { hasText: 'POS-1001' });
    await pos1001Row.getByRole('button', { name: 'Void / Refund' }).click();

    const voidDialog = page.getByRole('dialog');
    await expect(voidDialog).toBeVisible();
    await voidDialog.getByRole('button', { name: 'Void Entire Sale' }).click();
    await voidDialog.getByRole('button', { name: 'Approve with Manager PIN' }).click();

    const pinPrompt = page.getByRole('dialog', { name: 'Manager Authorization' });
    await expect(pinPrompt).toBeVisible();
    for (const d of '3344') {
      await pinPrompt.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(
      pinPrompt.getByText(/Manager or Assistant Manager PIN required/i)
    ).toBeVisible();

    for (const d of '4729') {
      await pinPrompt.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(pos1001Row).toContainText('VOIDED');

    // Bread stock restored to 28
    await page.getByRole('button', { name: 'Back to Register' }).click();
    await expect(breadPick).toContainText('28');

    // 2. Cashier sends Partial Refund request for 1x Eggs on POS-1002 -> Assistant Manager approves
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Receipts (2)' })
      .click();
    const pos1002Row = page.locator('tbody tr', { hasText: 'POS-1002' });
    await pos1002Row.getByRole('button', { name: 'Void / Refund' }).click();

    const refundDialog = page.getByRole('dialog');
    await refundDialog.getByRole('button', { name: 'Item Refund' }).click();
    await refundDialog
      .getByRole('button', { name: 'Increase refund quantity for Farm Fresh Eggs (Tray of 30)' })
      .click();
    await refundDialog.getByRole('button', { name: 'Send for Approval' }).click();
    await expect(pos1002Row).toContainText('PENDING');

    // Sign in as Assistant Manager -> Approvals tab -> Approve with Assistant PIN 1122
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'grace.void@example.com', 'Void Check Store', '1122');
    await page
      .getByRole('navigation', { name: 'Assistant manager dashboard sections' })
      .getByRole('button', { name: /Approvals \(1\)/ })
      .click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    const asstPinDialog = page.getByRole('dialog');
    for (const d of '1122') {
      await asstPinDialog.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(page.locator('main')).toContainText('Approved by Grace Akello');

    expect(errors).toEqual([]);
  });

  test('P. Split payment, Credit customer requirement & Debt repayment ledger', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // Register store and enable Credit payment method in Manager Settings
    await registerStoreViaUI(page, {
      managerName: 'Rachel Kigozi',
      managerEmail: 'rachel.credit@example.com',
      managerPhone: '0708112233',
      managerPin: '5190',
      storeName: 'Credit Plus Mart',
      location: 'Kabalagala',
      workers: [{ name: 'Moses Otim', pin: '2424' }],
    });

    await page.locator('footer').getByRole('button', { name: 'Settings' }).click();
    const settingsPage = page.getByRole('region', { name: 'Manager settings' });
    await settingsPage.getByRole('button', { name: 'Credit', exact: true }).click();
    await settingsPage.getByRole('button', { name: /Back to Overview/ }).click();

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Credit Plus Mart', 'Kabalagala', 'Moses Otim', '2424');
    await openShiftIfNeeded(page, '10000');

    // Add 2x Fresh Sliced Bread (9,000 total)
    const breadPick = page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ });
    await breadPick.click();
    await breadPick.click();

    // Switch to Split Payment: 4,000 Cash + 5,000 Credit
    await page.getByRole('button', { name: 'Split Payment' }).click();
    await page.getByLabel('Split Cash amount').fill('4000');
    await page.getByLabel('Split Credit amount').fill('5000');

    // Credit portion requires selecting a customer -> Complete button disabled until selected
    const completeBtn = page.getByRole('button', {
      name: 'Complete Sale & Show Receipt',
    });
    await expect(completeBtn).toBeDisabled();

    await page.locator('aside').getByRole('button', { name: 'Select' }).click();
    const custDialog = page.getByRole('dialog');
    await expect(custDialog).toBeVisible();
    await custDialog.getByRole('button', { name: 'New' }).click();
    await custDialog.locator('#new-cust-name').fill('Mama Amina');
    await custDialog.locator('#new-cust-phone').fill('0772554433');
    await custDialog.getByRole('button', { name: 'Save & Select' }).click();
    await expect(custDialog).toHaveCount(0);

    await expect(completeBtn).toBeEnabled();
    await completeBtn.click();

    const receiptDialog = page.getByRole('dialog');
    await expect(receiptDialog).toContainText('Split (Cash + Credit)');
    await receiptDialog.getByRole('button', { name: 'New Sale' }).click();

    // Open Credit tab -> Collect UGX 5,000 cash repayment -> balance becomes Clear / UGX 0
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Credit' })
      .click();
    await expect(page.locator('main')).toContainText('Mama Amina');
    await expect(page.locator('main')).toContainText('UGX 5,000');

    await page.getByRole('button', { name: 'Collect Payment' }).click();
    const repayDialog = page.getByRole('dialog');
    await repayDialog.getByRole('button', { name: 'Confirm Payment' }).click();
    const repayReceipt = page.getByRole('dialog');
    await expect(repayReceipt).toContainText('CREDIT PAYMENT RECEIPT');
    await repayReceipt.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('main')).toContainText('BalanceUGX 0');

    expect(errors).toEqual([]);
  });

  test('Q. Barcode linking & duplicate rejection, Cashier Item Request, Assistant Stock Count & Restock Request -> Manager approval', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'David Ssebaggala',
      managerEmail: 'david.stock@example.com',
      managerPhone: '0709334455',
      managerPin: '6262',
      storeName: 'Barcode Mart',
      location: 'Bugolobi',
      workers: [
        { name: 'Peter Kato', pin: '3344' },
        { name: 'Grace Akello', pin: '1122' },
      ],
      extraBranch: {
        name: 'Barcode Annex',
        location: 'Luzira',
        workers: [{ name: 'Ivan Otim', pin: '5566' }],
      },
      assignAssistantName: 'Grace Akello',
      assistantContact: 'grace.stock@example.com',
    });

    // Manager tries to add a product with duplicate barcode of existing catalog item -> rejected if duplicate
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();
    await page.getByRole('button', { name: '+ Add Product' }).click();
    const addDialog = page.getByRole('dialog', { name: 'Add Product' });
    await addDialog.locator('#prod-store').selectOption({ label: 'Barcode Mart' });
    await addDialog.locator('#prod-name').fill('Custom Juice');
    await addDialog.locator('#prod-category').fill('Beverages');
    await addDialog.locator('#prod-barcode').fill('6001001001001');
    // Scanner Enter suffix records barcode cleanly without submitting incomplete form
    await addDialog.locator('#prod-barcode').press('Enter');
    await expect(addDialog).toContainText('Barcode recorded');
    await addDialog.locator('#prod-cost').fill('2000');
    await addDialog.locator('#prod-sell').fill('3000');
    await addDialog.locator('#prod-initial-stock').fill('10');
    await addDialog.getByRole('button', { name: 'Save Product' }).click();

    // Now try adding a 2nd product with the exact same barcode '6001001001001' -> blocked!
    await page.getByRole('button', { name: '+ Add Product' }).click();
    const dupDialog = page.getByRole('dialog', { name: 'Add Product' });
    await dupDialog.locator('#prod-store').selectOption({ label: 'Barcode Mart' });
    await dupDialog.locator('#prod-name').fill('Duplicate Barcode Item');
    await dupDialog.locator('#prod-category').fill('Beverages');
    await dupDialog.locator('#prod-barcode').fill('6001001001001');
    await dupDialog.locator('#prod-cost').fill('1000');
    await dupDialog.locator('#prod-sell').fill('1500');
    await dupDialog.locator('#prod-initial-stock').fill('5');
    await dupDialog.getByRole('button', { name: 'Save Product' }).click();
    await expect(dupDialog).toContainText(/already assigned/i);
    await dupDialog.getByRole('button', { name: 'Cancel' }).click();

    // Cashier uses USB/Bluetooth HID keyboard-wedge scan without focusing search input -> adds Custom Juice directly to cart!
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Barcode Mart', 'Bugolobi', 'Peter Kato', '3344');
    await openShiftIfNeeded(page, '10000');

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type('6001001001001');
    await page.keyboard.press('Enter');
    await expect(page.locator('table')).toContainText('Custom Juice');
    await expect(page.locator('aside')).toContainText('UGX 3,000');

    // Also verify Barcode Reader mode inside scanner modal + linking unknown barcode '6009998887771'
    await page.getByRole('button', { name: 'Scan barcode with camera' }).click();
    const scanModal = page.getByRole('dialog');
    await expect(scanModal).toBeVisible();
    await scanModal.getByRole('tab', { name: 'Barcode Reader' }).click();
    await expect(scanModal).toContainText('USB / Bluetooth Barcode Reader Ready');
    await scanModal.locator('#manual-barcode-input').fill('6009998887771');
    await scanModal.getByRole('button', { name: 'Use Code' }).click();

    const unknownDialog = page.getByRole('dialog');
    await expect(unknownDialog).toContainText('Unknown Barcode');
    await unknownDialog.getByRole('button', { name: 'Link Barcode & Add to Cart' }).click();
    await expect(page.locator('aside')).not.toContainText('Grand TotalUGX 3,000');

    // Cashier logs a missing customer item request
    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Request Item' })
      .click();
    await page.locator('#req-item-name').fill('Almond Milk 1L');
    await page.locator('#req-cust-phone').fill('0772001122');
    await page.getByRole('button', { name: 'Log Item Request' }).click();
    await expect(page.locator('main')).toContainText('Almond Milk 1L');

    // Assistant Manager submits Restock Request (+10) & Category Stock Count
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'grace.stock@example.com', 'Barcode Mart', '1122');
    await page
      .getByRole('navigation', { name: 'Assistant manager dashboard sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();

    await page.getByRole('button', { name: 'Request Restock' }).click();
    await page.getByLabel('Requested quantity').fill('15');
    await page.getByRole('button', { name: 'Submit Restock Request' }).click();
    await expect(page.locator('main')).toContainText('+15');

    await page.getByRole('button', { name: 'Stock Count' }).click();
    await page.getByRole('button', { name: 'Submit Stock Count' }).click();
    await expect(page.locator('main')).toContainText('Submitted');

    // Manager approves Restock Request and accepts Stock Count in Inventory tab
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'david.stock@example.com', 'Barcode Mart', '6262');
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'Inventory' })
      .click();
    await expect(page.locator('main')).toContainText('Pending Restock Requests (1)');
    await expect(page.locator('main')).toContainText('Submitted Stock Counts (1)');
    await expect(page.locator('main')).toContainText('Almond Milk 1L');

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Accept Count', exact: true }).click();
    await expect(page.locator('main')).not.toContainText('Pending Restock Requests');
    await expect(page.locator('main')).not.toContainText('Submitted Stock Counts');

    // Accept & Stock Customer Item Request 'Almond Milk 1L' -> automatically clears notification from Manager side
    await page.getByRole('button', { name: 'Accept & Stock' }).click();
    const stockReqDialog = page.getByRole('dialog', { name: 'Add Product' });
    await expect(stockReqDialog.locator('#prod-name')).toHaveValue('Almond Milk 1L');
    await stockReqDialog.locator('#prod-cost').fill('6500');
    await stockReqDialog.locator('#prod-sell').fill('9000');
    await stockReqDialog.locator('#prod-initial-stock').fill('12');
    await stockReqDialog.getByRole('button', { name: 'Save Product' }).click();

    await expect(page.locator('main')).not.toContainText('Customer Item Requests');
    await expect(page.getByRole('table')).toContainText('Almond Milk 1L');

    expect(errors).toEqual([]);
  });

  test('R. Offline mode sale queueing + automatic online sync & M&A Activity Log filtering', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    await registerStoreViaUI(page, {
      managerName: 'Grace Nabirye',
      managerEmail: 'grace.offline@example.com',
      managerPhone: '0701223344',
      managerPin: '8181',
      storeName: 'Resilient Market',
      location: 'Kisaasi',
      workers: [{ name: 'Peter Kato', pin: '3344' }],
    });

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsWorker(page, 'Resilient Market', 'Kisaasi', 'Peter Kato', '3344');
    await openShiftIfNeeded(page, '25000');

    // Go offline -> Offline pill & queued receipt badge appear -> back online syncs queue
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByRole('banner')).toContainText('Offline');

    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();
    await expect(page.getByRole('dialog')).toContainText('Offline · Queued');
    await page.getByRole('dialog').getByRole('button', { name: 'New Sale' }).click();
    await expect(page.getByRole('banner')).toContainText('1 queued');

    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('banner')).toContainText('Online');
    await expect(page.getByRole('banner')).not.toContainText('queued');

    // Sign in as Manager -> M&A tab -> verify Store Activity Log records Shift & Sale and filters cleanly
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await loginAsManager(page, 'grace.offline@example.com', 'Resilient Market', '8181');
    await page
      .getByRole('navigation', { name: 'Manager sections' })
      .getByRole('button', { name: 'M&A' })
      .click();

    const activitySection = page.getByRole('region', { name: 'Store Activity Log' });
    await expect(activitySection).toBeVisible();
    await activitySection.getByLabel('Filter activity log by event type').selectOption('shift');
    await expect(activitySection).toContainText('Opened shift');
    await expect(activitySection).not.toContainText('POS-1001');

    await activitySection.getByLabel('Filter activity log by event type').selectOption('sale');
    await expect(activitySection).toContainText('POS-1001');

    expect(errors).toEqual([]);
  });

  test('S. Google Manager Sign-Up pre-fills email, skips email confirmation & renders 4 segments', async ({
    page,
  }) => {
    const errors: string[] = [];
    await attachErrorListeners(page, errors);
    await startFreshApp(page);

    // 1. From Phase 1, click Sign up with Google -> confirm Google email
    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const googleModal = page.getByRole('dialog', { name: 'Continue with Google' });
    await expect(googleModal).toBeVisible();
    await googleModal.locator('#google-signup-email').fill('google.mgr@gmail.com');
    await googleModal.getByRole('button', { name: 'Use Google Account' }).click();
    await expect(googleModal).toHaveCount(0);

    // Must remain on full form with email pre-filled, Verified via Google badge, and 4 segments!
    await expect(page.getByText('Step 1 of 4 · Manager Details')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');
    await expect(page.locator('#mgr-email')).toHaveValue('google.mgr@gmail.com');
    await expect(page.getByText('Verified via Google', { exact: true })).toBeVisible();

    await page.locator('#mgr-name').fill('Sarah Google');
    await page.locator('#mgr-phone').fill('0709445566');
    await page.locator('#mgr-pin').fill('4321');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 2 of 4: Store Information
    await expect(page.getByText('Step 2 of 4 · Store Information')).toBeVisible();
    await page.locator('#unit-primary-name').fill('Google Fresh Mart');
    await page.locator('#unit-primary-location').fill('Bugolobi');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('30');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 3 of 4: Checkout & Launch (verify USB/Bluetooth barcode reader toggle defaults ON)
    await expect(page.getByText('Step 3 of 4 · Checkout & Launch')).toBeVisible();
    await expect(
      page.getByRole('switch', { name: 'Use USB or Bluetooth barcode reader' })
    ).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Must skip Verify Email completely and jump straight to Step 4 of 4 · Staff Setup!
    await expect(page.getByRole('heading', { name: 'Verify email' })).toHaveCount(0);
    await expect(page.getByText('Step 4 of 4 · Staff Setup')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lastly, your staff' })).toBeVisible();

    // Back from Step 4 returns directly to Step 3 of 4
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByText('Step 3 of 4 · Checkout & Launch')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Step 4 of 4 · Staff Setup')).toBeVisible();

    await page.getByLabel('Google Fresh Mart cashier 1 full name').fill('Paul Kato');
    await page.getByLabel('Google Fresh Mart cashier 1 4-digit PIN').fill('7788');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    await expect(page.getByRole('heading', { name: 'Google Fresh Mart', level: 1 })).toBeVisible();

    // 2. Also verify unregistered email in LoginScreen Google modal offers direct 4-segment Google Sign-Up
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await page.getByRole('button', { name: 'Manager', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
    const loginGoogleModal = page.getByRole('dialog', { name: 'Continue with Google' });
    await loginGoogleModal.locator('#google-email-input').fill('brandnew.owner@gmail.com');
    await loginGoogleModal.getByRole('button', { name: 'Continue to PIN' }).click();
    await loginGoogleModal
      .getByRole('button', { name: /Sign up with this Google email \(brandnew\.owner@gmail\.com\)/ })
      .click();

    await expect(page.getByText('Step 1 of 4 · Manager Details')).toBeVisible();
    await expect(page.locator('#mgr-email')).toHaveValue('brandnew.owner@gmail.com');

    expect(errors).toEqual([]);
  });
});





