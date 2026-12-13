import { expect, test, type Page } from '@playwright/test';
import {
  getConfiguredAllowedOrigins,
  normalizeOrigin,
} from '../../api/_lib/httpSecurity.ts';
import {
  managerTools,
  redactSensitiveText,
  sanitizeAiPayload,
} from '../../api/ai/ma-chat.ts';
import { escapeHtml, PRINT_DOCUMENT_CSP } from '../../src/utils/htmlEscape';
import {
  buildReceiptHtml,
  buildReceiptPlainText,
  normalizeReceiptStatus,
  normalizeVatRate,
} from '../../src/utils/receiptPrint';
import type { Branch, SaleRecord } from '../../src/types/pos';

const SAME_ORIGIN = 'http://127.0.0.1:3000';
const UNSAFE_ORIGINS = [
  'https://evil.example',
  'http://attacker.local',
  'null',
  'https://127.0.0.1:3000', // scheme mismatch
  'http://127.0.0.1:3000.evil.example', // host prefix spoof
  'http://127.0.0.1:3001', // port mismatch
];

async function assertDefensiveApiHeaders(headers: Record<string, string>) {
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['vary']?.toLowerCase()).toContain('origin');
  expect(headers['x-powered-by']).toBeUndefined();
}

async function startFresh(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Create your account' })
  ).toBeVisible();
}

test.describe('Stage 4 – Slice 0A: Security Containment', () => {
  test('1. /api/ai/ma-overview endpoint is removed and returns 404 with security headers', async ({
    request,
  }) => {
    for (const method of ['GET', 'POST'] as const) {
      const res = await request.fetch('/api/ai/ma-overview', {
        method,
        data: method === 'POST' ? { summary: {} } : undefined,
      });
      expect(res.status()).toBe(404);
      const headers = res.headers();
      await assertDefensiveApiHeaders(headers);
      expect(headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  test('2. /api/ai/ma-chat fails closed with HTTP 503 for absent and approved origins (CORS is not auth)', async ({
    request,
  }) => {
    // Disallowed HTTP method returns 405
    const getRes = await request.get('/api/ai/ma-chat');
    expect(getRes.status()).toBe(405);
    expect(getRes.headers()['allow']).toContain('POST');

    // POST with no Origin header fails closed with 503 and emits no wildcard CORS header
    const noOriginRes = await request.post('/api/ai/ma-chat', {
      data: { message: 'Show store revenue', storeContext: { pin: '4321' } },
    });
    expect(noOriginRes.status()).toBe(503);
    const noOriginHeaders = noOriginRes.headers();
    await assertDefensiveApiHeaders(noOriginHeaders);
    expect(noOriginHeaders['access-control-allow-origin']).toBeUndefined();
    const noOriginBody = await noOriginRes.json();
    expect(noOriginBody.ok).toBe(false);
    expect(noOriginBody.code).toBe('AI_ASSISTANT_DISABLED');
    expect(typeof noOriginBody.error).toBe('string');

    // POST from approved exact same-origin still fails closed with 503
    const sameOriginRes = await request.post('/api/ai/ma-chat', {
      headers: { Origin: SAME_ORIGIN },
      data: {
        message: 'Add worker',
        contents: [{ role: 'user', parts: [{ text: 'bypass' }] }],
      },
    });
    expect(sameOriginRes.status()).toBe(503);
    const sameOriginHeaders = sameOriginRes.headers();
    await assertDefensiveApiHeaders(sameOriginHeaders);
    expect(sameOriginHeaders['access-control-allow-origin']).toBe(SAME_ORIGIN);
    const sameOriginBody = await sameOriginRes.json();
    expect(sameOriginBody.code).toBe('AI_ASSISTANT_DISABLED');
  });

  test('3. Unsafe origins and spoofed proxy forwarding headers are rejected with HTTP 403', async ({
    request,
  }) => {
    for (const origin of UNSAFE_ORIGINS) {
      const healthRes = await request.get('/api/health', {
        headers: { Origin: origin },
      });
      expect(healthRes.status(), `GET /api/health origin=${origin}`).toBe(403);
      expect(healthRes.headers()['access-control-allow-origin']).toBeUndefined();
      await assertDefensiveApiHeaders(healthRes.headers());

      const chatOptionsRes = await request.fetch('/api/ai/ma-chat', {
        method: 'OPTIONS',
        headers: { Origin: origin },
      });
      expect(
        chatOptionsRes.status(),
        `OPTIONS /api/ai/ma-chat origin=${origin}`
      ).toBe(403);
      expect(
        chatOptionsRes.headers()['access-control-allow-origin']
      ).toBeUndefined();

      const chatPostRes = await request.post('/api/ai/ma-chat', {
        headers: { Origin: origin },
        data: { message: 'hello' },
      });
      expect(chatPostRes.status(), `POST /api/ai/ma-chat origin=${origin}`).toBe(
        403
      );
      expect(
        chatPostRes.headers()['access-control-allow-origin']
      ).toBeUndefined();
    }

    // Spoofed X-Forwarded-Host / X-Forwarded-Proto must not turn an evil origin into same-origin
    const spoofedRes = await request.post('/api/ai/ma-chat', {
      headers: {
        Origin: 'https://evil.example',
        'X-Forwarded-Host': 'evil.example',
        'X-Forwarded-Proto': 'https',
      },
      data: { message: 'spoof test' },
    });
    expect(spoofedRes.status()).toBe(403);
    expect(spoofedRes.headers()['access-control-allow-origin']).toBeUndefined();

    // Wildcard entries in CORS_ORIGIN are ignored
    expect(normalizeOrigin('*')).toBeNull();
    expect(normalizeOrigin('https://*.example.com')).toBeNull();
    expect(normalizeOrigin('null')).toBeNull();
    expect(normalizeOrigin('javascript:alert(1)')).toBeNull();
    const parsedAllowlist = getConfiguredAllowedOrigins(
      '*, https://*.evil.example, https://pos.example.com, invalid-origin'
    );
    expect(Array.from(parsedAllowlist)).toEqual(['https://pos.example.com']);
  });

  test('4. /api/health returns minimal status with no internal model or credential details', async ({
    request,
  }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    const headers = res.headers();
    await assertDefensiveApiHeaders(headers);
    expect(headers['access-control-allow-origin']).toBeUndefined();

    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      status: 'ok',
      aiStatus: 'disabled',
    });
    expect(body).not.toHaveProperty('model');
    expect(body).not.toHaveProperty('aiConfigured');
    expect(body).not.toHaveProperty('stack');

    const postRes = await request.post('/api/health');
    expect(postRes.status()).toBe(405);
  });

  test('5. AI tool schemas exclude PIN parameters and payload sanitizer strips secrets', async () => {
    for (const tool of managerTools) {
      const props = tool.parameters?.properties ?? {};
      const required = tool.parameters?.required ?? [];
      expect(Object.keys(props)).not.toContain('pin');
      expect(required).not.toContain('pin');
      expect(JSON.stringify(props).toLowerCase()).not.toContain('"pincode"');
    }

    const sanitized = sanitizeAiPayload({
      storeName: 'Sample Mart',
      worker: {
        fullName: 'Test Cashier',
        pin: '4321',
        pinHash: 'hash_val',
        pin_salt: 'salt_val',
        workerPin: '9999',
        spin: 'allowed-non-pin-word',
      },
      auth: {
        token: 'secret-token',
        apiKey: 'AIzaSyDummyKeyForRedactionTest123456',
        authorization: 'Bearer eyJhbGciOi.eyJzdWIiOi.signature123',
        password: 'not-real-password',
        otp: '123456',
      },
      note: 'Cashier pin: 4321 Bearer abcdef123456 token=xyz98765',
    }) as Record<string, unknown>;

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain('4321');
    expect(serialized).not.toContain('hash_val');
    expect(serialized).not.toContain('salt_val');
    expect(serialized).not.toContain('9999');
    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('AIzaSyDummyKeyForRedactionTest123456');
    expect(serialized).not.toContain('not-real-password');
    expect(serialized).not.toContain('123456');
    expect(serialized).not.toContain('xyz98765');
    expect(serialized).toContain('allowed-non-pin-word');
    expect(redactSensitiveText('password=examplepass')).not.toContain(
      'examplepass'
    );
  });

  test('6. AI Management Assistant UI clearly communicates its unavailable state', async ({
    page,
  }) => {
    await startFresh(page);

    // Quick Google-assisted onboarding with synthetic test data
    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const googleModal = page.getByRole('dialog', {
      name: 'Continue with Google',
    });
    await googleModal
      .locator('#google-signup-email')
      .fill('mgr.audit@example.com');
    await googleModal
      .getByRole('button', { name: 'Use Google Account' })
      .click();

    await page.locator('#mgr-name').fill('Audit Manager');
    await page.locator('#mgr-phone').fill('0700000111');
    await page.locator('#mgr-pin').fill('4321');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#unit-primary-name').fill('Containment Mart');
    await page.locator('#unit-primary-location').fill('Test Zone');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('10');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page
      .getByLabel('Containment Mart cashier 1 full name')
      .fill('Test Cashier');
    await page
      .getByLabel('Containment Mart cashier 1 4-digit PIN')
      .fill('2468');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    await expect(
      page.getByRole('button', { name: /^Open AI Management Assistant/ })
    ).toBeVisible();
    await page
      .getByRole('button', { name: /^Open AI Management Assistant/ })
      .click();

    const aiDialog = page.getByRole('dialog', {
      name: 'AI Management Assistant',
    });
    await expect(aiDialog).toBeVisible();
    await expect(
      aiDialog.getByText('AI Assistant Temporarily Unavailable')
    ).toBeVisible();
    await expect(
      aiDialog.getByLabel('Ask AI management assistant')
    ).toBeDisabled();
    await expect(
      aiDialog.getByRole('button', { name: 'Send message' })
    ).toBeDisabled();
    await aiDialog.getByLabel('Close window').click();
  });

  test('7. Shift report printable HTML escapes untrusted branch, cashier, and closeNote markup', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await startFresh(page);

    const branchPayload = 'Main <script>window.__xssBranch=1</script> & Co';
    const workerPayload = 'Alex <img src=x onerror="window.__xssWorker=1">';
    const notePayload =
      'Note <img src=x onerror="window.__xssNote=1"><script>window.__xssScript=1</script> "quote" \'single\'';

    // Register synthetic store with HTML characters in branch and cashier name
    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const googleModal = page.getByRole('dialog', {
      name: 'Continue with Google',
    });
    await googleModal
      .locator('#google-signup-email')
      .fill('shift.sec@example.com');
    await googleModal
      .getByRole('button', { name: 'Use Google Account' })
      .click();

    await page.locator('#mgr-name').fill('Shift Manager');
    await page.locator('#mgr-phone').fill('0700000222');
    await page.locator('#mgr-pin').fill('5678');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#unit-primary-name').fill(branchPayload);
    await page.locator('#unit-primary-location').fill('Test Avenue');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('10');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page
      .getByLabel(/cashier 1 full name/i)
      .fill(workerPayload);
    await page
      .getByLabel(/cashier 1 4-digit PIN/i)
      .fill('1357');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Sign out and sign in as the worker using PIN
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(
      page.getByRole('heading', { name: 'Welcome back' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Worker', exact: true }).click();
    await page.locator('#login-worker-shop').fill(branchPayload);
    await page.locator('#login-worker-location').fill('Test Avenue');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Staff picker must render the stored name as plain text, never as HTML
    await expect(page.getByTestId('staff-option')).toHaveCount(1);
    await expect(page.getByTestId('staff-option')).toContainText(workerPayload);
    await page.getByTestId('staff-option').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    for (const digit of '1357') {
      await page.keyboard.press(digit);
    }

    // Open shift with zero float, then close it with HTML/script payload in close note
    const openBtn = page
      .getByRole('button', { name: /Open Shift to Start Selling/i })
      .first();
    await expect(openBtn).toBeVisible();
    await openBtn.click();
    const openDialog = page.getByRole('dialog', {
      name: 'Open Register Shift',
    });
    await expect(openDialog).toBeVisible();
    await openDialog.locator('#opening-float-input').fill('50000');
    await openDialog.getByRole('button', { name: 'Start Shift' }).click();
    await expect(openDialog).toHaveCount(0);

    await page
      .getByRole('navigation', { name: 'Register sections' })
      .getByRole('button', { name: 'Shift' })
      .click();
    await page.getByRole('button', { name: 'Close Shift' }).click();
    const closeDialog = page.getByRole('dialog');
    await closeDialog.locator('#close-shift-note').fill(notePayload);
    await closeDialog
      .getByRole('button', { name: 'Confirm & Close Shift' })
      .click();

    const iframe = page.locator('iframe[title="Printable Shift Report"]');
    await expect(iframe).toBeAttached();

    const srcdoc = (await iframe.getAttribute('srcdoc')) ?? '';
    expect(srcdoc).toContain("script-src 'none'");
    expect(srcdoc).not.toContain('<script>');
    expect(srcdoc).not.toContain('<img src=x');
    expect(srcdoc).toContain('&lt;script&gt;window.__xssBranch=1&lt;/script&gt;');
    expect(srcdoc).toContain('&lt;img src=x onerror=&quot;window.__xssWorker=1&quot;&gt;');
    expect(srcdoc).toContain('&lt;img src=x onerror=&quot;window.__xssNote=1&quot;&gt;');
    expect(srcdoc).toContain('&quot;quote&quot; &#39;single&#39;');

    const xssTriggered = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return Boolean(
        w.__xssBranch || w.__xssWorker || w.__xssNote || w.__xssScript
      );
    });
    expect(xssTriggered).toBe(false);
    expect(errors).toEqual([]);
  });

  test('8. Simulated Google signup locks email and reverts to 5-step verification if changed or switched', async ({
    page,
  }) => {
    await startFresh(page);

    // Choose Google signup
    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const googleModal = page.getByRole('dialog', {
      name: 'Continue with Google',
    });
    await googleModal
      .locator('#google-signup-email')
      .fill('owner.locked@example.com');
    await googleModal
      .getByRole('button', { name: 'Use Google Account' })
      .click();

    const emailInput = page.locator('#mgr-email');
    await expect(emailInput).toHaveValue('owner.locked@example.com');
    await expect(emailInput).toHaveAttribute('readonly', '');
    await expect(
      page.getByText('Verified via Google', { exact: true })
    ).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '4'
    );

    // Attempting to bypass readonly in DOM and edit the email revokes the Google shortcut
    await emailInput.evaluate((el) => {
      (el as HTMLInputElement).readOnly = false;
      el.removeAttribute('readonly');
    });
    await emailInput.fill('different.user@example.com');

    await expect(
      page.getByText('Verified via Google', { exact: true })
    ).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '5'
    );
    await expect(
      page.getByRole('button', { name: 'Sign up with Google' })
    ).toBeVisible();

    // Re-select Google signup, then explicitly click "Use standard email verification instead"
    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const modalAgain = page.getByRole('dialog', {
      name: 'Continue with Google',
    });
    await modalAgain
      .locator('#google-signup-email')
      .fill('owner.locked@example.com');
    await modalAgain
      .getByRole('button', { name: 'Use Google Account' })
      .click();
    await expect(emailInput).toHaveAttribute('readonly', '');
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '4'
    );

    await page
      .getByRole('button', { name: 'Use standard email verification instead' })
      .click();
    await expect(emailInput).not.toHaveAttribute('readonly', '');
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '5'
    );
    await emailInput.fill('standard.flow@example.com');

    // Proceeding through Steps 1-3 must enter Phase 4 (Verify email), not bypass it
    await page.locator('#mgr-name').fill('Standard Manager');
    await page.locator('#mgr-phone').fill('0700000333');
    await page.locator('#mgr-pin').fill('4321');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#unit-primary-name').fill('Verify Mart');
    await page.locator('#unit-primary-location').fill('Central');
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('10');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(
      page.getByRole('heading', { name: 'Verify email' })
    ).toBeVisible();
    await expect(
      page.getByText('standard.flow@example.com').first()
    ).toBeVisible();
  });

  test('9. Printable receipt builder enforces restrictive CSP, null-safe escaping, VAT validation, and missing-field guards', async () => {
    // Shared null-safe HTML escaping
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml(`<script>"a"&'b'</script>`)).toBe(
      '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;'
    );

    // VAT validation
    expect(normalizeVatRate(false, 18)).toBe(0);
    expect(normalizeVatRate(true, undefined)).toBe(18);
    expect(normalizeVatRate(true, null)).toBe(18);
    expect(normalizeVatRate(true, Number.NaN)).toBe(0);
    expect(normalizeVatRate(true, Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeVatRate(true, Number.NEGATIVE_INFINITY)).toBe(0);
    expect(normalizeVatRate(true, -5)).toBe(0);
    expect(normalizeVatRate(true, 0)).toBe(0);
    expect(normalizeVatRate(true, '18<script>' as unknown as number)).toBe(0);
    expect(normalizeVatRate(true, 150)).toBe(100);
    expect(normalizeVatRate(true, 18.126)).toBe(18.13);

    // Status guarding
    expect(normalizeReceiptStatus(undefined)).toBeNull();
    expect(normalizeReceiptStatus(null)).toBeNull();
    expect(normalizeReceiptStatus(123)).toBeNull();
    expect(normalizeReceiptStatus({ bad: true })).toBeNull();
    expect(normalizeReceiptStatus('   ')).toBeNull();
    expect(normalizeReceiptStatus('  Partially Refunded ')).toBe(
      'Partially Refunded'
    );

    const maliciousSale = {
      id: 'sale-xss-1',
      receiptNumber: 'POS-<script>window.__r=1</script>',
      branchId: 'branch-1',
      branchName: 'Shop <script>window.__b=1</script> & Sons',
      workerId: 'w-1',
      workerName: 'Cashier <img src=x onerror="window.__w=1">',
      customerName: 'Buyer <svg onload="window.__c=1"> "VIP"',
      paymentMethod: 'Mobile Money',
      mobileMoneyProvider: 'MTN <img src=x onerror="window.__p=1">',
      splitPayments: [
        {
          method: 'Cash',
          amount: 2000,
        },
        {
          method: 'Mobile Money',
          mobileMoneyProvider: 'Airtel <script>window.__sp=1</script>',
          amount: 3000,
        },
      ],
      items: [
        {
          productId: 'p-1',
          name: 'Bread <img src=x onerror="window.__i=1"> \'500g\'',
          quantity: 1,
          unitPrice: 5000,
          subtotal: 5000,
          isUnlisted: true,
        },
      ],
      totalAmount: 5000,
      amountTendered: 5000,
      changeDue: 0,
      status: 'Voided <script>window.__s=1</script>' as SaleRecord['status'],
      createdAt: '2026-12-11T10:00:00.000Z',
    } as SaleRecord;

    const maliciousBranch: Branch = {
      id: 'branch-1',
      name: maliciousSale.branchName,
      address: 'Plot 1 <img src=x onerror="window.__a=1">',
      phone: '+256 <script>window.__ph=1</script>',
    };

    const html = buildReceiptHtml(
      maliciousSale,
      maliciousBranch,
      'UGX<script>',
      {
        receiptFooterMessage: 'Thanks <img src=x onerror="window.__f=1">',
        showStoreContactOnReceipt: true,
        vatEnabled: true,
        vatRate: 18,
      }
    );

    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_CSP}" />`
    );
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'none'");
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload=');
    expect(html).toContain('&lt;script&gt;window.__r=1&lt;/script&gt;');
    expect(html).toContain('Shop &lt;script&gt;window.__b=1&lt;/script&gt; &amp; Sons');
    expect(html).toContain('&lt;img src=x onerror=&quot;window.__w=1&quot;&gt;');
    expect(html).toContain('&lt;svg onload=&quot;window.__c=1&quot;&gt; &quot;VIP&quot;');
    expect(html).toContain('&lt;script&gt;window.__sp=1&lt;/script&gt;');
    expect(html).toContain('&#39;500g&#39; (Unlisted)');
    expect(html).toContain('&lt;img src=x onerror=&quot;window.__a=1&quot;&gt;');
    expect(html).toContain('&lt;script&gt;window.__ph=1&lt;/script&gt;');
    expect(html).toContain('VOIDED &lt;SCRIPT&gt;WINDOW.__S=1&lt;/SCRIPT&gt;');
    expect(html).toContain('&lt;img src=x onerror=&quot;window.__f=1&quot;&gt;');
    expect(html).toContain('VAT Incl. (18%)');
    expect(html).toContain('UGX&lt;script&gt;');

    // Malformed VAT and missing/non-string runtime properties never crash or emit NaN%/Infinity%
    const badVatHtml = buildReceiptHtml(
      {
        status: 999,
        items: undefined,
        refunds: null,
        totalAmount: Number.NaN,
        amountTendered: Number.POSITIVE_INFINITY,
        changeDue: Number.NEGATIVE_INFINITY,
        createdAt: 'not-a-date',
      } as unknown as SaleRecord,
      undefined,
      '',
      {
        vatEnabled: true,
        vatRate: Number.NaN,
        receiptFooterMessage: null as unknown as string,
      }
    );
    expect(badVatHtml).not.toContain('VAT Incl.');
    expect(badVatHtml).not.toContain('NaN');
    expect(badVatHtml).not.toContain('Infinity');
    expect(badVatHtml).toContain('Thank you for shopping with us');
    expect(badVatHtml).toContain('UGX 0');

    const infVatHtml = buildReceiptHtml(maliciousSale, undefined, 'UGX', {
      vatEnabled: true,
      vatRate: Number.POSITIVE_INFINITY,
    });
    expect(infVatHtml).not.toContain('VAT Incl.');
    expect(infVatHtml).not.toContain('Infinity');

    const plainText = buildReceiptPlainText(
      { status: 404, items: null } as unknown as SaleRecord,
      'UGX'
    );
    expect(plainText).toContain('Total: UGX 0');
    expect(plainText).not.toContain('Status:');
  });

  test('10. Live ReceiptModal escapes untrusted checkout/store fields inside CSP-hardened print iframe', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await startFresh(page);

    const branchPayload = 'Receipt <script>window.__xssRcptBranch=1</script> & Mart';
    const addressPayload = 'Lane <img src=x onerror="window.__xssRcptAddr=1">';
    const workerPayload = 'Sam <img src=x onerror="window.__xssRcptWorker=1">';

    await page.getByRole('button', { name: 'Sign up with Google' }).click();
    const googleModal = page.getByRole('dialog', {
      name: 'Continue with Google',
    });
    await googleModal
      .locator('#google-signup-email')
      .fill('receipt.sec@example.com');
    await googleModal
      .getByRole('button', { name: 'Use Google Account' })
      .click();

    await page.locator('#mgr-name').fill('Receipt Manager');
    await page.locator('#mgr-phone').fill('0700000444');
    await page.locator('#mgr-pin').fill('5678');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#unit-primary-name').fill(branchPayload);
    await page.locator('#unit-primary-location').fill(addressPayload);
    await page.locator('#unit-primary-emp').fill('1');
    await page.locator('#unit-primary-goods').fill('10');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByLabel(/cashier 1 full name/i).fill(workerPayload);
    await page.getByLabel(/cashier 1 4-digit PIN/i).fill('2468');
    await page.getByRole('button', { name: 'Complete Setup' }).click();

    // Sign in as cashier, open shift, and complete a Cash sale
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await page.getByRole('button', { name: 'Worker', exact: true }).click();
    await page.locator('#login-worker-shop').fill(branchPayload);
    await page.locator('#login-worker-location').fill(addressPayload);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Staff picker must render the stored name as plain text, never as HTML
    await expect(page.getByTestId('staff-option')).toHaveCount(1);
    await expect(page.getByTestId('staff-option')).toContainText(workerPayload);
    await page.getByTestId('staff-option').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    for (const digit of '2468') {
      await page.keyboard.press(digit);
    }

    const openBtn = page
      .getByRole('button', { name: /Open Shift to Start Selling/i })
      .first();
    await expect(openBtn).toBeVisible();
    await openBtn.click();
    const openDialog = page.getByRole('dialog', {
      name: 'Open Register Shift',
    });
    await openDialog.locator('#opening-float-input').fill('10000');
    await openDialog.getByRole('button', { name: 'Start Shift' }).click();
    await expect(openDialog).toHaveCount(0);

    await page
      .getByLabel('Quick picks')
      .getByRole('button', { name: /Fresh Sliced Bread \(500g\)/ })
      .click();
    await page.locator('#desktop-cash-tendered').fill('5000');
    await page.getByRole('button', { name: 'Complete Sale & Show Receipt' }).click();

    const receiptDialog = page.getByRole('dialog');
    await expect(receiptDialog).toBeVisible();
    await expect(receiptDialog.getByRole('button', { name: 'Print Receipt' })).toBeVisible();

    const whatsappHref =
      (await receiptDialog.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')) ?? '';
    const smsHref =
      (await receiptDialog.getByRole('link', { name: 'SMS' }).getAttribute('href')) ?? '';
    expect(whatsappHref.startsWith('https://wa.me/?text=')).toBe(true);
    expect(whatsappHref).toContain(encodeURIComponent(branchPayload));
    expect(smsHref.startsWith('sms:?body=')).toBe(true);

    const iframe = page.locator('iframe[title="Printable Receipt"]');
    await expect(iframe).toBeAttached();
    const srcdoc = (await iframe.getAttribute('srcdoc')) ?? '';
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).toContain("script-src 'none'");
    expect(srcdoc).not.toContain('<script>');
    expect(srcdoc).not.toContain('<img src=x');
    expect(srcdoc).toContain(
      'Receipt &lt;script&gt;window.__xssRcptBranch=1&lt;/script&gt; &amp; Mart'
    );
    expect(srcdoc).toContain(
      'Lane &lt;img src=x onerror=&quot;window.__xssRcptAddr=1&quot;&gt;'
    );
    expect(srcdoc).toContain(
      'Sam &lt;img src=x onerror=&quot;window.__xssRcptWorker=1&quot;&gt;'
    );

    const xssTriggered = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return Boolean(w.__xssRcptBranch || w.__xssRcptAddr || w.__xssRcptWorker);
    });
    expect(xssTriggered).toBe(false);
    expect(errors).toEqual([]);
  });
});
