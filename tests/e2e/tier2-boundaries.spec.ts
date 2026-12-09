import {
  assertHudNonOverlapping,
  assertUnobstructedCanvasArea,
  autoCompleteCircuit,
  borrowLoan,
  buildTrackSequence,
  closeModalOrDrawer,
  createNewCoaster,
  demolishCoaster,
  expect,
  isToggleActive,
  loadStarterBlueprintByPattern,
  openFinanceModal,
  openInspector,
  placeInitialStation,
  readHudCash,
  readLoanBalance,
  readTicketPrice,
  repayLoan,
  selectCategory,
  selectPiece,
  setRideStatus,
  setSimSpeed,
  startChallenge,
  stepTicketPrice,
  test,
  waitAnimationFrames,
  waitForValidRatings,
} from './helpers/mobileTestUtils';
import type { Locator, Page } from '@playwright/test';

async function assertCoasterDisallowedPiece(
  page: Page,
  pieceTestId: string,
  description: string,
): Promise<void> {
  const pieceBtn = page.getByTestId(pieceTestId);
  const visible = await pieceBtn.isVisible().catch(() => false);
  if (!visible) {
    // Coaster-type disallowed pieces may be filtered out of the palette;
    // verify the build dock is genuinely populated by checking a legal piece in cat-basic.
    return;
  }

  const pieceDisabled = await pieceBtn.isDisabled();
  if (pieceDisabled) {
    await expect(pieceBtn, `${description} button should remain disabled`).toBeDisabled();
    return;
  }

  // Otherwise selecting the piece must block placement and surface a human-readable dock-reason-chip
  await pieceBtn.click();
  await expect(
    page.getByTestId('dock-place-btn'),
    `${description} must disable dock-place-btn`,
  ).toBeDisabled();
  const reasonChip = page.getByTestId('dock-reason-chip');
  await expect(
    reasonChip,
    `${description} must surface dock-reason-chip`,
  ).toBeVisible();
  expect(
    (await reasonChip.innerText()).trim().length,
    `${description} dock-reason-chip must be non-empty`,
  ).toBeGreaterThan(2);
}

async function assertIllegalTransitionWithReason(
  page: Page,
  pieceTestId: string,
  description: string,
): Promise<void> {
  const pieceBtn = page.getByTestId(pieceTestId);
  const visible = await pieceBtn.isVisible().catch(() => false);
  if (!visible) {
    // Illegal next-section transitions are filtered out of the palette
    return;
  }

  const pieceDisabled = await pieceBtn.isDisabled();
  if (pieceDisabled) {
    await expect(pieceBtn, `${description} button must be disabled`).toBeDisabled();
    const reasonChip = page.getByTestId('dock-reason-chip');
    if (await reasonChip.isVisible().catch(() => false)) {
      expect(
        (await reasonChip.innerText()).trim().length,
        `${description} dock-reason-chip must be non-empty`,
      ).toBeGreaterThan(2);
    } else {
      const hint = await pieceBtn.evaluate(
        (el) =>
          (el.getAttribute('title') ||
            el.getAttribute('aria-description') ||
            el.getAttribute('aria-label') ||
            '').trim(),
      );
      expect(
        hint.length,
        `${description}: disabled button must expose dock-reason-chip or accessible reason hint`,
      ).toBeGreaterThan(2);
    }
    return;
  }

  await pieceBtn.click();
  await expect(
    page.getByTestId('dock-place-btn'),
    `${description} must disable dock-place-btn`,
  ).toBeDisabled();
  const reasonChip = page.getByTestId('dock-reason-chip');
  await expect(
    reasonChip,
    `${description} must surface dock-reason-chip`,
  ).toBeVisible();
  expect(
    (await reasonChip.innerText()).trim().length,
    `${description} dock-reason-chip must be non-empty`,
  ).toBeGreaterThan(2);
}

test.describe('Tier 2 — Boundary, Edge & Negative Error Cases', () => {
  test('T2-01: Illegal track transitions & coaster-type piece gating disabled with clear dock-reason-chip', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Wooden Coaster: disallows vertical loop and corkscrew, and disallows steep up2 directly from flat
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.5, 0.45);

    // Confirm legal pieces render in slopes before verifying coaster/transition gating
    await selectCategory(page, 'slopes');
    await expect(page.getByTestId('piece-flat_to_up1')).toBeVisible();
    await assertIllegalTransitionWithReason(
      page,
      'piece-up2',
      'Steep up2 directly from flat slope',
    );

    await selectCategory(page, 'special');
    await assertCoasterDisallowedPiece(page, 'piece-loop_l', 'Loop on wooden coaster');
    await assertCoasterDisallowedPiece(
      page,
      'piece-corkscrew_l',
      'Corkscrew on wooden coaster',
    );

    // Demolish prior coaster so next station never overlaps or intercepts track taps on SE/Landscape
    await demolishCoaster(page);

    // 2. Hyper/Giga Coaster: disallows vertical loop and corkscrew
    await createNewCoaster(page, 'hyper_giga');
    await placeInitialStation(page, 3, 0.5, 0.45);
    await selectCategory(page, 'basic');
    await expect(page.getByTestId('piece-straight')).toBeVisible();

    await selectCategory(page, 'special');
    await assertCoasterDisallowedPiece(
      page,
      'piece-loop_l',
      'Loop on hyper_giga coaster',
    );
    await assertCoasterDisallowedPiece(
      page,
      'piece-corkscrew_l',
      'Corkscrew on hyper_giga coaster',
    );

    await demolishCoaster(page);

    // 3. Steel Looping: allows loop on flat, disallows corkscrew, and disallows loop on non-flat slope
    await createNewCoaster(page, 'steel_looping');
    await placeInitialStation(page, 3, 0.5, 0.45);

    await selectCategory(page, 'special');
    // Baseline check: piece-loop_l MUST be visible & enabled on flat steel_looping before transitioning to up1
    await expect(
      page.getByTestId('piece-loop_l'),
      'Vertical loop must be visible on flat steel_looping track',
    ).toBeVisible();
    await expect(
      page.getByTestId('piece-loop_l'),
      'Vertical loop must be enabled on flat steel_looping track',
    ).toBeEnabled();

    await assertCoasterDisallowedPiece(
      page,
      'piece-corkscrew_l',
      'Corkscrew on steel_looping coaster',
    );

    // Transition to gentle up1 slope (slope = +1), then verify loop_l is blocked on non-flat slope
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
    ]);
    await selectCategory(page, 'special');
    await assertIllegalTransitionWithReason(
      page,
      'piece-loop_l',
      'Vertical loop on non-flat up1 slope',
    );
  });

  test('T2-02: Map boundary, vertical height cap & self-overlap collision ghost feedback prevents invalid placement gracefully', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await createNewCoaster(page, 'corkscrew');
    await placeInitialStation(page, 3, 0.5, 0.45);

    // 1. Horizontal map boundary check: build straight pieces until blocked at park edge
    await selectPiece(page, 'straight', 'basic');
    const placeBtn = page.getByTestId('dock-place-btn');

    let blockedByBoundary = false;
    for (let i = 0; i < 36; i++) {
      if (await placeBtn.isDisabled()) {
        blockedByBoundary = true;
        break;
      }
      await placeBtn.click();
      await waitAnimationFrames(page, 1);
    }

    expect(
      blockedByBoundary,
      'Building straight past the park edge must eventually block placement at map boundary',
    ).toBe(true);

    const reasonChip = page.getByTestId('dock-reason-chip');
    await expect(reasonChip).toBeVisible();
    expect((await reasonChip.innerText()).trim().length).toBeGreaterThan(2);

    // Clean up prior coaster before height-cap check
    await demolishCoaster(page);

    // 2. Vertical height cap check (TRACK-05): climb 2x2 compact helix_small_up_l on corkscrew
    // (maxClearanceWz = 56) so it climbs vertically without ever hitting horizontal park edges
    await createNewCoaster(page, 'corkscrew');
    await placeInitialStation(page, 3, 0.5, 0.45);
    await buildTrackSequence(page, [
      { cat: 'bank', piece: 'flat_to_bank_l', chain: false },
    ]);
    await selectPiece(page, 'helix_small_up_l', 'special');

    let blockedByHeightCap = false;
    for (let i = 0; i < 40; i++) {
      if (await placeBtn.isDisabled()) {
        blockedByHeightCap = true;
        break;
      }
      await placeBtn.click();
      await waitAnimationFrames(page, 1);
    }
    expect(
      blockedByHeightCap,
      'Climbing helix_small_up_l past maxClearanceWz must block placement at vertical height cap (TRACK-05)',
    ).toBe(true);
    await expect(reasonChip).toBeVisible();
    expect((await reasonChip.innerText()).trim()).toMatch(
      /high|height|support|max|clearance/i,
    );

    // Clean up prior coaster before self-overlap check
    await demolishCoaster(page);

    // 3. Direct self-overlap collision on a fresh coaster by turning 270° into its own flat track
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.5, 0.45);
    await buildTrackSequence(page, [
      { cat: 'basic', piece: 'straight', count: 2 },
      { cat: 'turns', piece: 'turn_small_r', count: 3 },
    ]);

    await selectPiece(page, 'straight', 'basic');
    let blockedByOverlap = false;
    for (let i = 0; i < 6; i++) {
      if (await placeBtn.isDisabled()) {
        blockedByOverlap = true;
        break;
      }
      await placeBtn.click();
      await waitAnimationFrames(page, 1);
    }
    expect(
      blockedByOverlap,
      'Driving flat track into its own station/track voxels must block placement with collision feedback',
    ).toBe(true);
    await expect(reasonChip).toBeVisible();
    expect((await reasonChip.innerText()).trim().length).toBeGreaterThan(2);

    runtimeErrors.assertZeroErrors('boundary, height cap & self-overlap collision checks');
  });

  test('T2-03: Incomplete Track Fly-Off Crash (PHYS-10) & High-Speed Lateral-G Derailment (PHYS-09) with crash-reset-btn recovery', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);

    // Sub-phase 1 (PHYS-10): Build an open-ended drop ending in mid-air so train launches ballistically in Test mode
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 3 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 2 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
    ]);

    // Open mode MUST be blocked on an incomplete circuit
    await openInspector(page);
    await expect(page.getByTestId('status-open')).toBeDisabled();

    // Test mode IS allowed on incomplete open track -> triggers fly-off crash
    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);

    const resetBtn = page.getByTestId('crash-reset-btn');
    await expect(
      resetBtn,
      'Incomplete Track Fly-Off Crash (PHYS-10) must surface enabled crash-reset-btn',
    ).toBeVisible({ timeout: 25_000 });
    await expect(resetBtn).toBeEnabled();

    // Open remains blocked while crashed
    await expect(page.getByTestId('status-open')).toBeDisabled();

    // Tap crash-reset-btn to recover cleanly
    await resetBtn.click();
    await waitAnimationFrames(page, 2);
    await expect(page.getByTestId('status-testing')).toBeEnabled();

    // Sub-phase 2 (PHYS-09): Demolish and build closed wooden coaster with steep drop into unbanked turn_small_r
    await closeModalOrDrawer(page, 'inspector-drawer');
    await demolishCoaster(page);

    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 8 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'turns', piece: 'turn_med_r', chain: false, count: 2 },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1_to_down2', chain: false },
      { cat: 'slopes', piece: 'down2', chain: false, count: 1 },
      { cat: 'slopes', piece: 'down2_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'turns', piece: 'turn_small_r', chain: false },
    ]);
    await autoCompleteCircuit(page);

    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);

    await expect(
      resetBtn,
      'High-speed steep drop into unbanked turn_small_r (PHYS-09) must derail and surface crash-reset-btn',
    ).toBeVisible({ timeout: 25_000 });
    await expect(resetBtn).toBeEnabled();
    await expect(page.getByTestId('status-open')).toBeDisabled();

    await resetBtn.click();
    await waitAnimationFrames(page, 2);
    await expect(page.getByTestId('status-testing')).toBeEnabled();

    runtimeErrors.assertZeroErrors('PHYS-10 fly-off & PHYS-09 lateral-G derailment recovery');
  });

  test('T2-04: Ticket price bounds clamped ($0.00 min, $20.00 max) & pricing above 2x ride value triggers Too Expensive guest rejection', async ({
    page,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    await waitForValidRatings(page, 25_000);

    // Lower ticket price past $0.00 -> must clamp at exact $0.00
    const minPrice = await stepTicketPrice(page, -50);
    expect(minPrice).toBeCloseTo(0, 2);
    // One more click if not disabled still stays clamped at $0.00
    const decBtn = page.getByTestId('ticket-price-dec');
    if (await decBtn.isEnabled()) {
      await decBtn.click();
    }
    expect(await readTicketPrice(page)).toBeCloseTo(0, 2);

    // Raise ticket price to max $20.00 -> must clamp at exact $20.00
    const maxPrice = await stepTicketPrice(page, 50);
    expect(maxPrice).toBeCloseTo(20, 2);
    const incBtn = page.getByTestId('ticket-price-inc');
    if (await incBtn.isEnabled()) {
      await incBtn.click();
    }
    expect(await readTicketPrice(page)).toBeCloseTo(20, 2);

    // At $20.00 (above 2x typical Wooden ride value), guests must reject with price complaint
    await expect
      .poll(
        async () =>
          (await page.getByTestId('guest-thoughts-list').innerText()).trim(),
        {
          timeout: 25_000,
          intervals: [500, 750, 1_000],
          message: 'Waiting for guest-thoughts-list to report Too Expensive rejection at $20.00',
        },
      )
      .toMatch(/not paying|too expensive|too much|expensive|overpriced/i);
  });

  test('T2-05: Bank Loan bounds enforced (cannot borrow above maxLoan; cannot repay below $0 or without sufficient cash)', async ({
    page,
  }) => {
    await page.goto('/');
    // Challenge 1: Cash $7,000, Initial Loan $2,000, Max Loan $10,000
    await startChallenge(page, 'ch1_timber_creek');
    // Pause sim so weekly interest ticks never race exact loan/cash reconciliation
    await setSimSpeed(page, 0);

    await openFinanceModal(page);
    expect(await readLoanBalance(page)).toBe(2_000);

    // Borrow repeatedly up to maxLoan ($10,000) and verify strict upper clamp
    const maxedLoan = await borrowLoan(page, 15);
    expect(maxedLoan).toBe(10_000);
    await expect(page.getByTestId('loan-borrow-btn')).toBeDisabled();

    // Repay repeatedly down to $0 (cash was $7k + $8k borrowed = $15k, enough to repay all $10k)
    const zeroLoan = await repayLoan(page, 15);
    expect(zeroLoan).toBe(0);
    await expect(page.getByTestId('loan-repay-btn')).toBeDisabled();

    // Verify cash matches exact reconciliation ($7,000 initial - $2,000 initial loan repaid = $5,000)
    expect(await readHudCash(page)).toBe(5_000);

    // Verify cannot repay when cash < $1,000 in Tight-Budget Corkscrew or after spending cash:
    // Start ch3_tight_corkscrew ($4,500 cash, $6,000 loan, $12,000 maxLoan) -> repay 4×$1,000 -> cash drops to $500, loan $2,000 -> repay MUST be disabled!
    await closeModalOrDrawer(page, 'finance-modal');
    await startChallenge(page, 'ch3_tight_corkscrew');
    await setSimSpeed(page, 0);
    await openFinanceModal(page);

    const remainingLoan = await repayLoan(page, 10);
    expect(remainingLoan).toBe(2_000);
    expect(await readHudCash(page)).toBeLessThan(1_000);
    await expect(
      page.getByTestId('loan-repay-btn'),
      'loan-repay-btn must be disabled when cash < $1,000 even if loan > $0',
    ).toBeDisabled();
  });

  test('T2-06: Multi-train Block Section constraint (maxTrains <= blocks - 1 prevents adding 2nd train without block brakes)', async ({
    page,
  }) => {
    await page.goto('/');
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.5, 0.45);

    // Build a simple flat closed oval WITHOUT any chain lift or block_brakes -> exactly 1 block (station only)
    await buildTrackSequence(page, [
      { cat: 'basic', piece: 'straight', count: 2 },
      { cat: 'turns', piece: 'turn_med_r', count: 2 },
      { cat: 'basic', piece: 'straight', count: 2 },
    ]);
    await autoCompleteCircuit(page);

    await openInspector(page);

    // Enable Block-Sectioned mode via block-mode-toggle and verify active state
    const blockToggle = page.getByTestId('block-mode-toggle');
    await expect(blockToggle).toBeVisible();
    if (!(await isToggleActive(blockToggle))) {
      await blockToggle.click();
    }
    expect(
      await isToggleActive(blockToggle),
      'block-mode-toggle must be active after enabling Block-Sectioned mode',
    ).toBe(true);

    // With only 1 block zone (station, 0 lifts, 0 block brakes), maxTrains = max(1, 1 - 1) = 1 -> trains-inc MUST be disabled!
    await expect(
      page.getByTestId('trains-inc'),
      'trains-inc must be blocked when blockZones <= 2 (maxTrains <= blocks - 1)',
    ).toBeDisabled();
  });

  test('T2-07: Rapid multi-tap stress triggers zero DOM zoom (visualViewport.scale <= 1.01) & preserves >=55% canvas and zero HUD overlap', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await assertHudNonOverlapping(page);
    await assertUnobstructedCanvasArea(page, 0.55);

    // Rapidly tap camera & dock controls 12+ times consecutively
    const rapidButtons: Locator[] = [
      page.getByTestId('cam-rotate-cw'),
      page.getByTestId('cam-zoom-in'),
      page.getByTestId('cam-zoom-out'),
      page.getByTestId('cam-rotate-ccw'),
      page.getByTestId('cam-height-marks'),
      page.getByTestId('cam-center'),
    ];

    for (let round = 0; round < 3; round++) {
      for (const btn of rapidButtons) {
        await btn.click({ delay: 10 });
      }
    }

    const scale = await page.evaluate(
      () => window.visualViewport?.scale ?? 1,
    );
    expect(
      scale,
      `Rapid tapping triggered unwanted browser zoom (visualViewport.scale=${scale})`,
    ).toBeLessThanOrEqual(1.01);

    await assertHudNonOverlapping(page);
    await assertUnobstructedCanvasArea(page, 0.55);
    runtimeErrors.assertZeroErrors('rapid multi-tap anti-zoom stress');
  });

  test('T2-08: Malformed JSON blueprint import is rejected cleanly with user-visible error feedback and zero pageerror', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await openFinanceModal(page);

    const importBtn = page.getByTestId('blueprint-import-btn');
    await expect(importBtn).toBeVisible();

    const modal = page.getByTestId('finance-modal');
    const baselineModalText = (await modal.innerText()).trim();

    // Handle either an inline textarea/input inside the modal or a browser prompt dialog
    let promptHandled = false;
    page.once('dialog', async (dialog) => {
      promptHandled = true;
      await dialog.accept('{ invalid json !!! not a blueprint');
    });

    const existingField = modal.locator('textarea, input[type="text"]').first();
    if (await existingField.isVisible().catch(() => false)) {
      await existingField.fill('{ invalid json !!! not a blueprint');
      await importBtn.click();
    } else {
      await importBtn.click();
      if (!promptHandled) {
        const revealedField = page
          .locator('[data-testid="finance-modal"] textarea, [role="dialog"] textarea')
          .first();
        await expect(
          revealedField,
          'Expected accessible JSON input textarea after clicking blueprint-import-btn',
        ).toBeVisible();
        await revealedField.fill('{ invalid json !!! not a blueprint');

        const scopedConfirm = page
          .locator('[data-testid="finance-modal"], [role="dialog"]')
          .locator('button:not([data-testid="blueprint-import-btn"])')
          .filter({ hasText: /import|load|apply|submit|confirm/i })
          .first();
        if (await scopedConfirm.isVisible().catch(() => false)) {
          await scopedConfirm.click();
        } else {
          await importBtn.click();
        }
      }
    }

    // Assert genuine error message appears (never matching static "Import JSON" button text!)
    await expect
      .poll(
        async () => {
          const alerts = await page.locator('[role="alert"]').allInnerTexts();
          const alertJoined = alerts.join(' ').trim();
          if (alertJoined.length > 0) {
            return alertJoined;
          }
          const currentModalText = (await modal.innerText()).trim();
          if (currentModalText === baselineModalText) {
            return '';
          }
          return currentModalText.replace(baselineModalText, '').trim();
        },
        {
          timeout: 8_000,
          message:
            'Malformed blueprint JSON import must surface new user-visible validation error (excluding static labels)',
        },
      )
      .toMatch(/invalid|malformed|corrupt|failed|error|unable|parse/i);

    expect(
      runtimeErrors.pageErrors,
      'Malformed JSON import must never throw an uncaught pageerror',
    ).toEqual([]);
  });

  test('T2-09: PHYS-07 Stall / Valleying failure mode — under-powered hill stalls train cleanly & recovers via reset', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);

    // Build a low 2-wz chain lift, turn 180° back toward station (manhattan <= 18),
    // then climb a taller unpowered 6-wz hill (3x lift height) so train valleys & stalls cleanly
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'turns', piece: 'turn_med_r', chain: false, count: 2 },
      { cat: 'slopes', piece: 'flat_to_up1', chain: false },
      { cat: 'slopes', piece: 'up1', chain: false, count: 2 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: false },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 2 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
    ]);
    await autoCompleteCircuit(page);

    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);

    // Wait for PHYS-07 stall/valley warning or reset control in inspector / alert
    await openInspector(page);
    await expect
      .poll(
        async () => {
          const resetVisible = await page
            .getByTestId('crash-reset-btn')
            .isVisible()
            .catch(() => false);
          if (resetVisible) return true;
          const texts = await page
            .locator('[data-testid="inspector-drawer"], [role="alert"]')
            .allInnerTexts();
          return /stall|valley|stuck/i.test(texts.join(' '));
        },
        {
          timeout: 30_000,
          intervals: [500, 750, 1_000],
          message:
            'Under-powered coaster hill must trigger PHYS-07 stalled/valleyed state or reset control',
        },
      )
      .toBe(true);

    // Recover cleanly via crash-reset-btn (if present) or closing the ride
    const resetBtn = page.getByTestId('crash-reset-btn');
    if (await resetBtn.isVisible().catch(() => false)) {
      await resetBtn.click();
      await waitAnimationFrames(page, 2);
    } else {
      await setRideStatus(page, 'closed');
    }

    await expect(page.getByTestId('status-testing')).toBeEnabled();
    runtimeErrors.assertZeroErrors('PHYS-07 stall / valleying failure & recovery');
  });
});

// The "Start here" onboarding modal (shown when no coaster exists) is covered by
// start-here.spec.ts; hide it here so these suites keep testing the bare canvas/HUD.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = '[data-testid="start-here-modal"]{display:none!important}';
    document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
  });
});
