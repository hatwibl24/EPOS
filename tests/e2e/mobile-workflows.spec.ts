import { expect, test, type Locator, type Page } from '@playwright/test';

const MOBILE_VIEWPORTS = [
  { name: '320x600', width: 320, height: 600 },
  { name: '375x812', width: 375, height: 812 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
] as const;

interface StoreSeedConfig {
  managerName: string;
  managerEmail: string;
  managerPhone: string;
  managerPin: string;
  storeName: string;
  location: string;
  workers: Array<{ name: string; pin: string }>;
  assignAssistant?: {
    name: string;
    contact: string;
  };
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

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => {
    const docEl = document.documentElement;
    return {
      innerWidth: window.innerWidth,
      docClientWidth: docEl.clientWidth,
      docScrollWidth: docEl.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
    };
  });
  expect(
    metrics.docScrollWidth,
    `[${contextLabel}] Horizontal overflow: docScrollWidth=${metrics.docScrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(
    metrics.bodyScrollWidth,
    `[${contextLabel}] Body horizontal overflow: bodyScrollWidth=${metrics.bodyScrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertDialogFitsViewport(page: Page, contextLabel: string) {
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();

  const metrics = await dialog.evaluate((el) => {
    const innerW = window.innerWidth;
    const innerH = window.innerHeight;
    // Find the actual modal card element inside the backdrop if the role="dialog" is the backdrop
    const card =
      el.classList.contains('fixed') && el.firstElementChild instanceof HTMLElement
        ? el.firstElementChild
        : (el as HTMLElement);
    const rect = card.getBoundingClientRect();

    const interactiveEls = Array.from(
      card.querySelectorAll<HTMLElement>('button, input, select, [role="button"]')
    ).filter((node) => {
      const style = window.getComputedStyle(node);
      const r = node.getBoundingClientRect();
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        r.width > 0 &&
        r.height > 0
      );
    });

    const outOfBounds: string[] = [];
    for (const node of interactiveEls) {
      const r = node.getBoundingClientRect();
      const label =
        node.getAttribute('aria-label') ||
        node.textContent?.trim().slice(0, 30) ||
        node.tagName;
      if (r.left < -1 || r.right > innerW + 1) {
        outOfBounds.push(`${label} (x=${Math.round(r.left)}..${Math.round(r.right)}, vpW=${innerW})`);
      }
    }

    const overflowContainers: string[] = [];
    const paperPreview = card.querySelector<HTMLElement>('.font-mono');
    if (paperPreview && paperPreview.scrollWidth > paperPreview.clientWidth + 2) {
      overflowContainers.push(
        `Receipt paper horizontal overflow: ${paperPreview.scrollWidth} > ${paperPreview.clientWidth}`
      );
    }

    return {
      innerW,
      innerH,
      rect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      },
      outOfBounds,
      overflowContainers,
    };
  });

  expect(
    metrics.rect.left,
    `[${contextLabel}] Modal extends past left edge`
  ).toBeGreaterThanOrEqual(-1);
  expect(
    metrics.rect.right,
    `[${contextLabel}] Modal extends past right edge`
  ).toBeLessThanOrEqual(metrics.innerW + 1);
  expect(
    metrics.rect.top,
    `[${contextLabel}] Modal extends above top edge`
  ).toBeGreaterThanOrEqual(-1);
  expect(
    metrics.rect.bottom,
    `[${contextLabel}] Modal extends below bottom edge (${metrics.rect.bottom} > ${metrics.innerH})`
  ).toBeLessThanOrEqual(metrics.innerH + 1);
  expect(
    metrics.outOfBounds,
    `[${contextLabel}] Interactive controls clipped horizontally outside dialog viewport`
  ).toEqual([]);
  expect(
    metrics.overflowContainers,
    `[${contextLabel}] Internal modal content clipped horizontally`
  ).toEqual([]);
}

async function assertKeyButtonsAccessibleAndUnclipped(
  page: Page,
  contextLabel: string
) {
  const issues = await page.evaluate(() => {
    const innerW = window.innerWidth;
    const innerH = window.innerHeight;
    const problems: string[] = [];

    // Check fixed bars / headers / main action buttons not inside overflow-x-auto strips
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('button')).filter(
      (btn) => {
        const style = window.getComputedStyle(btn);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const r = btn.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        // Skip items inside deliberately horizontally scrollable strips (Quick Picks / nav pills)
        const inScrollStrip = Boolean(btn.closest('.overflow-x-auto'));
        if (inScrollStrip) return false;
        return true;
      }
    );

    for (const btn of buttons) {
      const r = btn.getBoundingClientRect();
      const label =
        btn.getAttribute('aria-label') ||
        btn.textContent?.trim().replace(/\s+/g, ' ').slice(0, 40) ||
        'button';

      if (r.left < -1 || r.right > innerW + 1) {
        problems.push(
          `Button "${label}" outside viewport horizontally (${Math.round(r.left)}..${Math.round(r.right)} vs ${innerW})`
        );
      }

      // Check fixed elements vertically within screen
      const inFixedBar = Boolean(btn.closest('.fixed'));
      if (inFixedBar && (r.top < -1 || r.bottom > innerH + 1)) {
        problems.push(
          `Fixed button "${label}" outside viewport vertically (${Math.round(r.top)}..${Math.round(r.bottom)} vs ${innerH})`
        );
      }

      // Check text clipping inside button when not marked truncate
      if (!btn.className.includes('truncate') && btn.scrollWidth > btn.clientWidth + 3) {
        problems.push(
          `Button "${label}" text clipped (scrollWidth=${btn.scrollWidth} > clientWidth=${btn.clientWidth})`
        );
      }
    }

    // Check sibling overlap within same positioning layer (static-vs-static and fixed-vs-fixed)
    const rects = buttons.map((btn) => ({
      label:
        btn.getAttribute('aria-label') ||
        btn.textContent?.trim().replace(/\s+/g, ' ').slice(0, 30) ||
        'button',
      rect: btn.getBoundingClientRect(),
      inDialog: Boolean(btn.closest('[role="dialog"]')),
      isFixed: Boolean(btn.closest('.fixed') || window.getComputedStyle(btn).position === 'fixed'),
    }));

    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        if (rects[i].inDialog !== rects[j].inDialog) continue;
        if (rects[i].isFixed !== rects[j].isFixed) continue;
        const a = rects[i].rect;
        const b = rects[j].rect;
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapX > 2 && overlapY > 2) {
          problems.push(
            `Overlapping buttons: "${rects[i].label}" and "${rects[j].label}"`
          );
        }
      }
    }

    return problems;
  });

  expect(issues, `[${contextLabel}] Layout/clipping/overlap defects`).toEqual([]);
}

async function assertInputReachableWithMobileKeyboard(
  page: Page,
  input: Locator,
  vpWidth: number,
  vpHeight: number,
  contextLabel: string
) {
  await input.click();
  await input.scrollIntoViewIfNeeded();
  const shrunkHeight = Math.max(300, vpHeight - 250);
  await page.setViewportSize({ width: vpWidth, height: shrunkHeight });
  await input.scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);

  const box = await input.boundingBox();
  expect(box, `[${contextLabel}] Input boundingBox missing`).not.toBeNull();
  expect(
    box!.y,
    `[${contextLabel}] Focused input top (${box!.y}) above viewport`
  ).toBeGreaterThanOrEqual(-1);
  expect(
    box!.y + box!.height,
    `[${contextLabel}] Focused input bottom (${box!.y + box!.height}) hidden below shrunk keyboard viewport (${shrunkHeight})`
  ).toBeLessThanOrEqual(shrunkHeight + 1);

  await page.setViewportSize({ width: vpWidth, height: vpHeight });
  await page.waitForTimeout(80);
}

async function assertInputClearOfStickyBar(
  page: Page,
  input: Locator,
  contextLabel: string
) {
  const result = await input.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const stickyBars = Array.from(document.querySelectorAll<HTMLElement>('.fixed')).filter(
      (bar) => {
        if (bar.getAttribute('role') === 'dialog') return false;
        const s = window.getComputedStyle(bar);
        return s.display !== 'none' && s.bottom === '0px';
      }
    );
    for (const bar of stickyBars) {
      const br = bar.getBoundingClientRect();
      if (r.bottom > br.top + 1 && r.top < br.bottom) {
        return { obscured: true, inputBottom: r.bottom, barTop: br.top };
      }
    }
    return { obscured: false, inputBottom: r.bottom, barTop: window.innerHeight };
  });

  expect(
    result.obscured,
    `[${contextLabel}] Focused input obscured by bottom sticky bar (inputBottom=${result.inputBottom}, barTop=${result.barTop})`
  ).toBe(false);
}

async function registerStoreMobileViaUI(
  page: Page,
  cfg: StoreSeedConfig,
  vpWidth: number,
  vpHeight: number
) {
  await assertNoHorizontalOverflow(page, 'Signup Phase 1');

  await page.locator('#mgr-name').fill(cfg.managerName);
  await page.locator('#mgr-email').fill(cfg.managerEmail);
  await page.locator('#mgr-phone').fill(cfg.managerPhone);
  await page.locator('#mgr-pin').fill(cfg.managerPin);
  await assertInputReachableWithMobileKeyboard(
    page,
    page.locator('#mgr-pin'),
    vpWidth,
    vpHeight,
    'Signup Phase 1 PIN'
  );
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Store information' })).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Signup Phase 2');
  await page.locator('#unit-primary-name').fill(cfg.storeName);
  await page.locator('#unit-primary-location').fill(cfg.location);
  await page.locator('#unit-primary-emp').fill(String(cfg.workers.length));
  await page.locator('#unit-primary-goods').fill('40');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Checkout & launch setup' })).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Signup Phase 3');
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  await page.getByRole('button', { name: 'MTN MoMo', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Verify email' })).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Signup Phase 4');
  await page.getByRole('button', { name: 'Send code' }).click();
  const codeText = await page.locator('text=/\\d{3}-\\d{3}/').first().innerText();
  const m = codeText.match(/(\d{3})-(\d{3})/);
  if (!m) throw new Error(`OTP not found in "${codeText}"`);
  const digits = `${m[1]}${m[2]}`;
  for (let i = 0; i < 6; i++) {
    await page.getByLabel(`Verification digit ${i + 1}`).fill(digits[i]);
  }
  await page.getByRole('button', { name: 'Verify', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Lastly, your staff' })).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Signup Phase 5');
  for (let i = 0; i < cfg.workers.length; i++) {
    await page.getByLabel(`${cfg.storeName} cashier ${i + 1} full name`).fill(cfg.workers[i].name);
    await page.getByLabel(`${cfg.storeName} cashier ${i + 1} 4-digit PIN`).fill(cfg.workers[i].pin);
  }
  await page.getByRole('button', { name: 'Complete Setup' }).click();
  await expect(page.getByRole('heading', { name: cfg.storeName, level: 1 })).toBeVisible();
}

for (const vp of MOBILE_VIEWPORTS) {
  test.describe(`Mobile Viewport ${vp.name}`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
      isMobile: true,
    });

    test('Cashier checkout, mobile drawer, Cash & MoMo sales, receipts, and layout ergonomics', async ({
      page,
    }) => {
      const errors: string[] = [];
      await attachErrorListeners(page, errors);
      await startFreshApp(page);

      await registerStoreMobileViaUI(
        page,
        {
          managerName: 'Sarah Nakato',
          managerEmail: 'sarah.mob@example.com',
          managerPhone: '0705112233',
          managerPin: '4729',
          storeName: 'Mobile Mart',
          location: 'Kampala Road',
          workers: [{ name: 'Peter Kato', pin: '3344' }],
        },
        vp.width,
        vp.height
      );

      // Verify Manager Dashboard Overview fits mobile cleanly before signing out
      await assertNoHorizontalOverflow(page, `${vp.name} Manager Initial Overview`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Manager Initial Overview`);
      await page.getByRole('button', { name: 'Sign Out' }).click();

      // Login Screen as Worker
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Login Screen`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Login Screen`);

      await page.getByRole('button', { name: 'Worker', exact: true }).click();
      await page.locator('#login-worker-shop').fill('Mobile Mart');
      await page.locator('#login-worker-location').fill('Kampala Road');
      await assertInputReachableWithMobileKeyboard(
        page,
        page.locator('#login-worker-location'),
        vp.width,
        vp.height,
        `${vp.name} Worker Location Input`
      );
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('heading', { name: "Who's working?" })).toBeVisible();
      await page.getByTestId('staff-option').filter({ hasText: 'Peter Kato' }).tap();

      // PIN Modal check on mobile
      await assertDialogFitsViewport(page, `${vp.name} Worker PinModal`);
      for (const d of '3344') {
        await page.getByRole('dialog').getByRole('button', { name: d, exact: true }).tap();
      }

      // Cashier Dashboard loaded -> open shift cleanly
      const searchInput = page.getByLabel('Search products manually');
      await expect(searchInput).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Cashier Register Empty`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Cashier Register Empty`);
      await openShiftIfNeeded(page);

      // Test Quick Picks
      const quickPicks = page.getByLabel('Quick picks');
      const breadQuickPick = quickPicks.getByRole('button', {
        name: /Fresh Sliced Bread \(500g\)/,
      });
      await expect(breadQuickPick).toBeVisible();
      await breadQuickPick.tap();
      await expect(breadQuickPick).toContainText('27');

      // Search for product and add to cart
      await searchInput.fill('Farm Fresh Eggs');
      const eggsResult = page.getByRole('button', { name: /Farm Fresh Eggs \(Tray of 30\)/ });
      await expect(eggsResult).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Search Dropdown Open`);
      await eggsResult.tap();
      await expect(searchInput).toHaveValue('');

      // Check phone cart rows (md:hidden) and adjust quantities
      const incBreadBtn = page.getByLabel('Increase Fresh Sliced Bread (500g) quantity').first();
      await expect(incBreadBtn).toBeVisible();
      await incBreadBtn.tap(); // Bread qty = 2 (9,000) + Eggs qty = 1 (14,500) => Total = UGX 23,500

      const eggsQtyInput = page.getByLabel('Quantity for Farm Fresh Eggs (Tray of 30)').first();
      await expect(eggsQtyInput).toBeVisible();
      await eggsQtyInput.fill('2'); // Bread 2 (9,000) + Eggs 2 (29,000) => 38,000
      const decEggsBtn = page.getByLabel('Decrease Farm Fresh Eggs (Tray of 30) quantity').first();
      await decEggsBtn.tap(); // Back to 1 => 23,500
      await expect(eggsQtyInput).toHaveValue('1');

      await assertNoHorizontalOverflow(page, `${vp.name} Cashier Cart Populated`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Cashier Cart Populated`);
      await assertInputClearOfStickyBar(page, eggsQtyInput, `${vp.name} Cart Qty Input`);

      // Verify sticky Charge bar and Unlisted/Hold modals fit mobile cleanly
      await page.getByRole('button', { name: /\+ Unlisted/ }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Unlisted Item Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();

      await page.getByRole('button', { name: 'Hold Cart' }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Hold Cart Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();

      // Verify primary mobile touch target sizes (>= 36px height)
      const chargeBox = await page.getByRole('button', { name: 'Charge', exact: true }).boundingBox();
      expect(chargeBox!.height).toBeGreaterThanOrEqual(40);
      const incBox = await incBreadBtn.boundingBox();
      expect(incBox!.height).toBeGreaterThanOrEqual(36);
      expect(incBox!.width).toBeGreaterThanOrEqual(36);

      // Verify sticky Charge bar and open mobile checkout drawer
      const chargeBtn = page.getByRole('button', { name: 'Charge', exact: true });
      await expect(chargeBtn).toBeVisible();
      await chargeBtn.tap();

      const checkoutDrawer = page.getByRole('dialog', { name: 'Mobile checkout payment' });
      await expect(checkoutDrawer).toBeVisible();
      await assertDialogFitsViewport(page, `${vp.name} Mobile Checkout Drawer`);
      await assertNoHorizontalOverflow(page, `${vp.name} Mobile Checkout Drawer Open`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Mobile Checkout Drawer Open`);

      // Verify drawer can be closed cleanly
      await checkoutDrawer.getByLabel('Close payment sheet').tap();
      await expect(checkoutDrawer).not.toBeVisible();

      // Re-open drawer for Cash checkout validation & completion
      await chargeBtn.tap();
      await expect(checkoutDrawer).toBeVisible();
      await expect(checkoutDrawer).toContainText('UGX 23,500');

      const mobileCashInput = page.locator('#mobile-cash-tendered');
      await mobileCashInput.fill('10000');
      await assertInputReachableWithMobileKeyboard(
        page,
        mobileCashInput,
        vp.width,
        vp.height,
        `${vp.name} Mobile Cash Tendered`
      );
      await expect(checkoutDrawer).toContainText('Amount Short');
      await expect(checkoutDrawer).toContainText('UGX 13,500');
      const completeBtn = checkoutDrawer.getByRole('button', {
        name: 'Complete Sale & Show Receipt',
      });
      await expect(completeBtn).toBeDisabled();

      // Valid Cash payment: 30,000 -> Change UGX 6,500
      await mobileCashInput.fill('30000');
      await expect(checkoutDrawer).toContainText('Balance / Change');
      await expect(checkoutDrawer).toContainText('UGX 6,500');
      await expect(completeBtn).toBeEnabled();
      await completeBtn.tap();

      // Receipt verification on mobile
      const cashReceipt = page.getByRole('dialog');
      await expect(cashReceipt).toContainText('Receipt POS-1001');
      await expect(cashReceipt).toContainText('UGX 23,500');
      await expect(cashReceipt).toContainText('Cash Tendered');
      await expect(cashReceipt).toContainText('UGX 30,000');
      await expect(cashReceipt).toContainText('UGX 6,500');
      await assertDialogFitsViewport(page, `${vp.name} Cash ReceiptModal`);
      await assertNoHorizontalOverflow(page, `${vp.name} Cash ReceiptModal`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Cash ReceiptModal`);

      await cashReceipt.getByRole('button', { name: 'New Sale' }).tap();
      await expect(cashReceipt).not.toBeVisible();

      // Complete Mobile Money (MTN MoMo) sale via drawer
      await quickPicks.getByRole('button', { name: /Whole Fresh Milk \(500ml\)/ }).tap();
      await chargeBtn.tap();
      await expect(checkoutDrawer).toBeVisible();

      await checkoutDrawer.getByRole('button', { name: 'Mobile Money', exact: true }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Mobile Checkout Drawer (MoMo)`);

      const momoInput = page.locator('#mobile-momo-amount');
      await momoInput.fill('1000');
      await expect(checkoutDrawer).toContainText('Amount Short');
      await expect(completeBtn).toBeDisabled();

      await checkoutDrawer.getByRole('button', { name: 'Exact', exact: true }).tap();
      await expect(momoInput).toHaveValue('3,200');
      await expect(checkoutDrawer).toContainText('Balance / Change');
      await expect(checkoutDrawer).toContainText('UGX 0');
      await expect(completeBtn).toBeEnabled();
      await completeBtn.tap();

      const momoReceipt = page.getByRole('dialog');
      await expect(momoReceipt).toContainText('Receipt POS-1002');
      await expect(momoReceipt).toContainText('Mobile Money (MTN MoMo)');
      await expect(momoReceipt).toContainText('Amount Sent');
      await assertDialogFitsViewport(page, `${vp.name} MoMo ReceiptModal`);
      await momoReceipt.getByRole('button', { name: 'New Sale' }).tap();

      // Receipts navigation + inspecting receipt on mobile
      await page
        .getByRole('navigation', { name: 'Register sections' })
        .getByRole('button', { name: 'Receipts (2)' })
        .tap();
      await expect(page.getByRole('heading', { name: 'My Receipts' })).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} My Receipts View`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} My Receipts View`);

      await page.getByRole('button', { name: /POS-1002/ }).tap();
      const reopenedReceipt = page.getByRole('dialog');
      await expect(reopenedReceipt).toContainText('Receipt POS-1002');
      await assertDialogFitsViewport(page, `${vp.name} Inspected ReceiptModal`);
      await reopenedReceipt.getByRole('button', { name: 'Done' }).tap();

      await page.getByRole('button', { name: 'Back to Register' }).tap();
      await expect(searchInput).toBeVisible();
      await page.getByRole('button', { name: 'Sign Out' }).tap();
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

      expect(errors).toEqual([]);
    });

    test('Mobile navigation, Manager & Assistant Manager usability, login/logout, and dialogs fit', async ({
      page,
    }) => {
      const errors: string[] = [];
      await attachErrorListeners(page, errors);
      await startFreshApp(page);

      // Register store with 2 workers, then promote Grace Akello to Assistant Manager
      await registerStoreMobileViaUI(
        page,
        {
          managerName: 'Sarah Nakato',
          managerEmail: 'sarah.nav@example.com',
          managerPhone: '0706112233',
          managerPin: '4729',
          storeName: 'Nav Mart',
          location: 'Kololo Hill',
          workers: [
            { name: 'Peter Kato', pin: '3344' },
            { name: 'Grace Akello', pin: '1122' },
          ],
        },
        vp.width,
        vp.height
      );

      // Navigate all Manager mobile tabs & verify overflow/buttons
      const mobileMgrNav = page.getByRole('navigation', { name: 'Manager sections mobile' });
      await expect(mobileMgrNav).toBeVisible();

      // Overview -> tap KPI card detail -> open New Store modal check avoided since it navigates; open Inventory Add Item
      await page.getByRole('button', { name: /Today's Revenue/i }).tap();
      await assertNoHorizontalOverflow(page, `${vp.name} Manager Overview Detail`);

      for (const tabLabel of ['Inventory', 'Team', 'Sales', 'M&A'] as const) {
        await mobileMgrNav.getByRole('button', { name: tabLabel, exact: true }).tap();
        await assertNoHorizontalOverflow(page, `${vp.name} Manager Tab ${tabLabel}`);
        await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Manager Tab ${tabLabel}`);
      }

      // Verify M&A date filter and Slow-Moving / Dead Stock card render without duplicate Log Expense button
      await expect(page.getByRole('group', { name: 'Analysis date filter' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Slow-Moving / Dead Stock' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log Expense' })).toHaveCount(0);

      // Verify Record Expense modal from Overview fits viewport cleanly
      await mobileMgrNav.getByRole('button', { name: 'Overview', exact: true }).tap();
      await page.getByRole('button', { name: 'Record Expense' }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Overview Record Expense Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // Verify Reset sample data is moved out of main footer into Settings, Settings clears AI FAB, and no excess empty scroll gap below footer
      await expect(page.locator('footer').getByRole('button', { name: 'Reset sample data' })).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const fabAndScrollClearance = await page.evaluate(() => {
        const footer = document.querySelector('footer');
        const settingsBtn = Array.from(document.querySelectorAll('footer button')).find((b) =>
          b.textContent?.includes('Settings')
        );
        const fabBtn = document.querySelector('button[aria-label^="Open AI Management Assistant"]');
        if (!footer || !settingsBtn || !fabBtn) return { ok: false, deadGap: 999 };
        const a = settingsBtn.getBoundingClientRect();
        const b = fabBtn.getBoundingClientRect();
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        const footerBottomDoc = footer.getBoundingClientRect().bottom + window.scrollY;
        const scrollHeight = document.documentElement.scrollHeight;
        const deadGap = Math.max(0, scrollHeight - footerBottomDoc);
        return { ok: !(overlapX > 0 && overlapY > 0), deadGap };
      });
      expect(fabAndScrollClearance.ok, `${vp.name} Footer Settings overlaps AI FAB at bottom scroll`).toBe(true);
      expect(fabAndScrollClearance.deadGap, `${vp.name} Excess dead scroll gap below footer`).toBeLessThanOrEqual(48);
      await page.evaluate(() => window.scrollTo(0, 0));

      // Verify Manager Settings page fits viewport & contains Store Switcher, Profile, Theme, Font, Reset sample data & Delete Store modal
      await page.locator('footer').getByRole('button', { name: 'Settings' }).tap();
      const mgrSettingsPage = page.getByRole('region', { name: 'Manager settings' });
      await expect(mgrSettingsPage).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Manager Settings Page`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Manager Settings Page`);
      await expect(mgrSettingsPage.getByLabel('Active store for settings')).toBeVisible();
      await expect(mgrSettingsPage.getByRole('heading', { name: 'Store Profile & Receipt Setup' })).toBeVisible();
      await expect(mgrSettingsPage.getByRole('button', { name: 'Dark', exact: true })).toBeVisible();
      await expect(mgrSettingsPage.getByRole('button', { name: 'DM Sans', exact: true })).toBeVisible();
      await expect(mgrSettingsPage.getByRole('button', { name: 'Reset sample data' })).toBeVisible();
      await expect(mgrSettingsPage.getByRole('button', { name: 'Delete Store' })).toBeVisible();
      await mgrSettingsPage.getByRole('button', { name: 'Delete Store' }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Delete Store Confirmation Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await mgrSettingsPage.getByRole('button', { name: /Back to Overview/ }).tap();
      await expect(page.getByRole('region', { name: 'Payment breakdown' })).toBeVisible();

      // Verify AI Assistant drawer opens, fits mobile viewport, and closes cleanly
      await page.getByRole('button', { name: /^Open AI Management Assistant/ }).tap();
      await assertDialogFitsViewport(page, `${vp.name} AI Management Assistant Dialog`);
      await page.getByLabel('Close window').tap();

      // Open Add Product modal in Inventory tab (single store -> no store filter dropdown) and verify dialog fits & closes cleanly
      await mobileMgrNav.getByRole('button', { name: 'Inventory', exact: true }).tap();
      await expect(page.getByLabel('Filter inventory by store')).toHaveCount(0);
      await page.getByRole('button', { name: /Add Product/i }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Manager Add Product Modal`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Manager Add Product Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
      await expect(page.getByRole('dialog')).not.toBeVisible();

      // Open Add New Worker modal in Team tab & confirm zero Supervisor/Make Assistant buttons
      await mobileMgrNav.getByRole('button', { name: 'Team', exact: true }).tap();
      await expect(page.locator('main')).not.toContainText(/supervisor/i);
      await expect(page.getByRole('button', { name: /Make Asst|Make Assistant/i })).toHaveCount(0);
      await page.getByRole('button', { name: /Add New Worker/i }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Manager Add New Worker Modal`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Manager Add New Worker Modal`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
      await expect(page.getByRole('dialog')).not.toBeVisible();

      // Sign Out -> Manager tab -> Test Google Sign-In dialog fit & PIN modal fit -> Assistant Manager flow
      await page.getByRole('button', { name: 'Sign Out' }).click();
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

      await page.getByRole('button', { name: 'Manager', exact: true }).tap();
      await page.getByRole('button', { name: 'Sign in with Google' }).tap();
      await assertDialogFitsViewport(page, `${vp.name} Google Sign-In Modal`);
      await assertNoHorizontalOverflow(page, `${vp.name} Google Sign-In Modal`);
      await page.getByRole('dialog').getByRole('button', { name: /sarah\.nav@example\.com/ }).tap();

      // Now Manager PinModal should open cleanly and fit viewport
      await assertDialogFitsViewport(page, `${vp.name} Manager PinModal`);
      for (const d of '4729') {
        await page.getByRole('dialog').getByRole('button', { name: d, exact: true }).tap();
      }
      await expect(page.getByRole('heading', { name: 'Nav Mart', level: 1 })).toBeVisible();

      // Verify Team tab on mobile
      await mobileMgrNav.getByRole('button', { name: 'Team', exact: true }).tap();
      await assertNoHorizontalOverflow(page, `${vp.name} Manager Team`);

      // Sign Out to verify clean logout & re-login as Worker
      await page.getByRole('button', { name: 'Sign Out' }).click();
      await page.getByRole('button', { name: 'Worker', exact: true }).tap();
      await page.locator('#login-worker-shop').fill('Nav Mart');
      await page.locator('#login-worker-location').fill('Kololo Hill');
      await page.getByRole('button', { name: 'Sign in' }).tap();
      await expect(page.getByRole('heading', { name: "Who's working?" })).toBeVisible();
      await page.getByTestId('staff-option').filter({ hasText: 'Peter Kato' }).tap();
      for (const d of '3344') {
        await page.getByRole('dialog').getByRole('button', { name: d, exact: true }).tap();
      }
      await expect(page.getByLabel('Search products manually')).toBeVisible();
      // Worker Settings page allows changing Theme ONLY
      await page.locator('footer').getByRole('button', { name: 'Settings' }).tap();
      const workerSettings = page.getByRole('region', { name: 'Appearance settings' });
      await expect(workerSettings).toBeVisible();
      await expect(workerSettings.getByRole('button', { name: 'Light', exact: true })).toBeVisible();
      await expect(page.getByText('Font Style')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Delete Store' })).toHaveCount(0);
      await assertNoHorizontalOverflow(page, `${vp.name} Worker Settings Page`);
      await workerSettings.getByRole('button', { name: 'Light', exact: true }).tap();
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
      await workerSettings.getByRole('button', { name: 'Dark', exact: true }).tap();
      await page.getByRole('button', { name: /Back to Register/ }).tap();
      await page.getByRole('button', { name: 'Sign Out' }).click();
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

      // Verify Assistant Manager dashboard + Checkout<->Dashboard mobile switching
      // Register a quick second store as manager so Assistant Manager assignment prompt triggers
      await page.getByRole('button', { name: 'Manager', exact: true }).tap();
      await page.locator('#login-mgr-contact').fill('sarah.nav@example.com');
      await page.locator('#login-mgr-shop').fill('Nav Mart');
      await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
      for (const d of '4729') {
        await page.getByRole('dialog').getByRole('button', { name: d, exact: true }).tap();
      }
      await page.getByRole('button', { name: 'Register New Store' }).tap();
      await expect(page.getByText('Step 1 of 3 · Store Information')).toBeVisible();
      await page.locator('#unit-primary-name').fill('Nav Annex');
      await page.locator('#unit-primary-location').fill('Bugolobi');
      await page.locator('#unit-primary-emp').fill('1');
      await page.locator('#unit-primary-goods').fill('20');
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByText('Step 2 of 3 · Checkout & Launch')).toBeVisible();
      await page.getByRole('button', { name: 'Cash', exact: true }).click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByText('Step 3 of 3 · Staff Setup')).toBeVisible();
      await page.getByLabel('Nav Annex cashier 1 full name').fill('Paul Kato');
      await page.getByLabel('Nav Annex cashier 1 4-digit PIN').fill('8899');
      await page.getByRole('button', { name: 'Complete Setup' }).click();

      // Assistant Manager popup fits mobile viewport
      const asstPopup = page.getByRole('dialog');
      await expect(asstPopup).toBeVisible();
      await assertDialogFitsViewport(page, `${vp.name} Assistant Assignment Modal`);
      await asstPopup.getByRole('button', { name: /Grace Akello/ }).tap();
      await asstPopup.locator('#asst-popup-contact').fill('grace.nav@example.com');
      await asstPopup.getByRole('button', { name: /Confirm & Next|Finish Setup/ }).tap();
      const secondSkip = page.getByRole('dialog').getByRole('button', { name: /Skip/ });
      if (await secondSkip.isVisible().catch(() => false)) {
        await secondSkip.tap();
      }

      // Now multi-store: verify Team "Change" button & Inventory store filter dropdown on mobile
      await mobileMgrNav.getByRole('button', { name: 'Team', exact: true }).tap();
      const notNowBtn = page.getByRole('dialog').getByRole('button', { name: 'Not Now' });
      if (await notNowBtn.isVisible().catch(() => false)) {
        await notNowBtn.tap();
      }
      await assertNoHorizontalOverflow(page, `${vp.name} Multi-Store Manager Team`);
      await expect(
        page.getByRole('button', { name: 'Change assistant manager for Nav Mart' })
      ).toBeVisible();
      await mobileMgrNav.getByRole('button', { name: 'Inventory', exact: true }).tap();
      await expect(page.getByLabel('Filter inventory by store')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Multi-Store Manager Inventory`);
      await mobileMgrNav.getByRole('button', { name: 'Sales', exact: true }).tap();
      await expect(page.getByLabel('Filter by store')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Multi-Store Manager Sales`);

      // Sign out and log in as Assistant Manager via Worker tab -> switch Checkout <-> Store Dashboard
      await page.getByRole('button', { name: 'Sign Out' }).click();
      await page.getByRole('button', { name: 'Worker', exact: true }).tap();
      await page.locator('#login-worker-shop').fill('Nav Mart');
      await page.locator('#login-worker-location').fill('Kololo Hill');
      await page.getByRole('button', { name: 'Sign in' }).tap();
      await expect(page.getByRole('heading', { name: "Who's working?" })).toBeVisible();
      await page.getByTestId('staff-option').filter({ hasText: 'Grace Akello' }).tap();
      for (const d of '1122') {
        await page.getByRole('dialog').getByRole('button', { name: d, exact: true }).tap();
      }

      await expect(page.getByLabel('Search products manually')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Assistant Checkout Mode`);
      await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Assistant Checkout Mode`);

      // Switch to Store Dashboard via visible mobile header tab
      const mobileDashTab = page.locator('.sm\\:hidden').getByRole('tab', { name: 'Store Dashboard' });
      await expect(mobileDashTab).toBeVisible();
      await mobileDashTab.tap();

      await expect(page.getByRole('heading', { name: 'Nav Mart', level: 1 })).toBeVisible();
      const asstNav = page.getByRole('navigation', { name: 'Assistant manager dashboard sections' });
      await expect(asstNav).toBeVisible();
      for (const label of ['Store Progress', 'Inventory', 'Sales & Staff'] as const) {
        await asstNav.getByRole('button', { name: label, exact: true }).tap();
        await assertNoHorizontalOverflow(page, `${vp.name} Assistant Tab ${label}`);
        await assertKeyButtonsAccessibleAndUnclipped(page, `${vp.name} Assistant Tab ${label}`);
      }

      // Assistant Manager Settings page is Theme-only
      await page.locator('footer').getByRole('button', { name: 'Settings' }).tap();
      await expect(page.getByRole('region', { name: 'Appearance settings' })).toBeVisible();
      await expect(page.getByText('Font Style')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Delete Store' })).toHaveCount(0);
      await assertNoHorizontalOverflow(page, `${vp.name} Assistant Settings Page`);
      await page.getByRole('button', { name: /Back to Store Progress/ }).tap();

      // Switch back to Checkout tab and Sign Out
      const mobileCheckoutTab = page.locator('.sm\\:hidden').getByRole('tab', { name: 'Checkout' });
      await mobileCheckoutTab.tap();
      await expect(page.getByLabel('Search products manually')).toBeVisible();
      await page.getByRole('button', { name: 'Sign Out' }).click();
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

      expect(errors).toEqual([]);
    });
  });
}
