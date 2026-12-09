import {
  VERBAL_RATING_BAND_RE,
  assertCanvasNonBlank,
  assertHudNonOverlapping,
  assertMobileViewportShell,
  assertUnobstructedCanvasArea,
  autoCompleteCircuit,
  borrowLoan,
  buildTrackSequence,
  closeModalOrDrawer,
  createNewCoaster,
  ensureServiceWorkerControlled,
  enterSandboxMode,
  expect,
  flushAutosave,
  isToggleActive,
  loadStarterBlueprintByPattern,
  openFinanceModal,
  openInspector,
  placeInitialStation,
  readHudCash,
  readHudGuests,
  readLoanBalance,
  readProfitHr,
  readRideValue,
  readThroughput,
  readTicketPrice,
  repayLoan,
  setRideStatus,
  setSimSpeed,
  startChallenge,
  stepTicketPrice,
  test,
  waitAnimationFrames,
  waitForCanvasMotion,
  waitForValidRatings,
} from './helpers/mobileTestUtils';

test.describe('Tier 4 — Real-World End-User Application Scenarios', () => {
  test('T4-01: Scenario 1 — Sandbox Build-Test-Open Journey (Wooden Coaster piece-by-piece + Auto-Complete + Test E/I/N + Open + Profit/hr)', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await enterSandboxMode(page);
    await assertCanvasNonBlank(page);

    // 1. Create a Wooden Roller Coaster and build piece-by-piece with chain lift & airtime hills
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);

    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 4 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'turns', piece: 'turn_med_r', chain: false },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 3 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'turns', piece: 'turn_med_r', chain: false },
      { cat: 'slopes', piece: 'flat_to_up1', chain: false },
      { cat: 'slopes', piece: 'up1_to_flat', chain: false },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'basic', piece: 'brakes', chain: false },
    ]);

    // 2. Close circuit with Smart Auto-Complete
    await autoCompleteCircuit(page);

    // 3. Run Test lap at 4x to compute OpenRCT2 E/I/N ratings
    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);
    const ratings = await waitForValidRatings(page, 30_000);
    expect(ratings.excitement).toBeGreaterThan(0);
    expect(ratings.intensity).toBeGreaterThan(0);
    expect(ratings.excitementText).toMatch(VERBAL_RATING_BAND_RE);

    // 4. Open coaster to guests and tune ticket price to profitable fair value
    await setRideStatus(page, 'open');
    const rideVal = await readRideValue(page);
    expect(rideVal).toBeGreaterThan(0);

    const currentPrice = await readTicketPrice(page);
    const targetPrice = Math.max(1.5, Math.min(4.0, Math.floor(rideVal * 0.8 * 2) / 2));
    await stepTicketPrice(page, Math.round((targetPrice - currentPrice) / 0.5));

    // 5. Verify positive Profit/hr, throughput & guest attendance
    await expect
      .poll(
        async () => {
          const profit = await readProfitHr(page);
          const throughput = await readThroughput(page);
          const guests = await readHudGuests(page);
          return profit > 0 && throughput > 0 && guests > 0;
        },
        {
          timeout: 30_000,
          intervals: [500, 750, 1_000],
          message: 'Waiting for opened Wooden Coaster to generate positive Profit/hr and throughput',
        },
      )
      .toBe(true);

    // 6. Close inspector drawer and confirm live animated train rendering on canvas via polling
    await closeModalOrDrawer(page, 'inspector-drawer');
    await waitForCanvasMotion(page, {
      timeoutMs: 10_000,
      minChangedFraction: 0.001,
      label: 'open Wooden Coaster live animation',
    });

    runtimeErrors.assertZeroErrors('Scenario 1 Sandbox Build-Test-Open');
  });

  test('T4-02: Scenario 2 — Steel Looping Multi-Train & Block Brakes safe high-throughput operation', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await enterSandboxMode(page);

    // Load the Steel Looping starter blueprint (features vertical loops + block brakes)
    await loadStarterBlueprintByPattern(page, /loop|schwarzkopf/i);
    await assertCanvasNonBlank(page);

    await openInspector(page);
    // Ensure ride is closed before modifying block mode & train count
    await setRideStatus(page, 'closed');

    // Enable Block-Sectioned mode and verify active state
    const blockToggle = page.getByTestId('block-mode-toggle');
    await expect(blockToggle).toBeVisible();
    if (!(await isToggleActive(blockToggle))) {
      await blockToggle.click();
    }
    expect(
      await isToggleActive(blockToggle),
      'block-mode-toggle must be active after enabling Block-Sectioned mode',
    ).toBe(true);

    // Reset to 1 train, then unconditionally add a 2nd train and verify trains-dec is enabled (>= 2 trains)
    const trainsDec = page.getByTestId('trains-dec');
    for (let i = 0; i < 4; i++) {
      if (await trainsDec.isDisabled()) break;
      await trainsDec.click();
    }

    const trainsInc = page.getByTestId('trains-inc');
    await expect(
      trainsInc,
      'Multi-block Steel Looping coaster must allow adding a 2nd train',
    ).toBeEnabled();
    await trainsInc.click();
    await expect(
      trainsDec,
      'trains-dec must be enabled after configuring >= 2 trains',
    ).toBeEnabled();

    // Open ride at 4x and verify E/I/N ratings, strong throughput, and zero crashes
    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);

    const ratings = await waitForValidRatings(page, 30_000);
    expect(ratings.excitement).toBeGreaterThan(3.0);

    await expect
      .poll(
        async () => {
          const throughput = await readThroughput(page);
          const profit = await readProfitHr(page);
          return throughput > 0 && profit > 0;
        },
        {
          timeout: 30_000,
          intervals: [500, 750, 1_000],
          message: 'Waiting for 2-train Steel Looping coaster to deliver strong throughput & profit',
        },
      )
      .toBe(true);

    // Verify crash-reset-btn never triggered (safe block-sectioned multi-train spacing)
    await expect(page.getByTestId('crash-reset-btn')).toBeHidden();
    runtimeErrors.assertZeroErrors('Scenario 2 Steel Looping Multi-Train');
  });

  test('T4-03: Scenario 3 — Challenge 1 (Timber Creek Debut) Full Playthrough (Budget, Loan, Qualifying Wooden Coaster & Live Banner)', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');

    // 1. Launch Challenge 1 (Timber Creek Debut: $7,000 cash, $2,000 loan, Wooden coaster)
    await startChallenge(page, 'ch1_timber_creek');
    // Pause sim so weekly interest ticks never race exact loan/cash reconciliation
    await setSimSpeed(page, 0);

    const banner = page.getByTestId('challenge-status-banner');
    await expect(banner).toBeVisible();
    const initialBannerText = (await banner.innerText()).trim();
    expect(initialBannerText.length).toBeGreaterThan(5);

    const startCash = await readHudCash(page);
    expect(startCash).toBe(7_000);

    // 2. Borrow $2,000 working capital via Finance Modal & verify exact reconciliation
    await openFinanceModal(page);
    expect(await readLoanBalance(page)).toBe(2_000);
    expect(await borrowLoan(page, 2)).toBe(4_000);
    expect(await readHudCash(page)).toBe(9_000);
    await closeModalOrDrawer(page, 'finance-modal');

    // 3. Build a Wooden Coaster within budget & verify cash decreases on construction
    const cashBeforeBuild = await readHudCash(page);
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 3 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'turns', piece: 'turn_med_r', chain: false },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 3 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'turns', piece: 'turn_med_r', chain: false },
      { cat: 'basic', piece: 'brakes', chain: false },
    ]);
    await autoCompleteCircuit(page);

    const cashAfterBuild = await readHudCash(page);
    expect(
      cashAfterBuild,
      'Building coaster pieces in Challenge 1 must deduct construction cost from park cash',
    ).toBeLessThan(cashBeforeBuild);

    // 4. Open coaster at 4x speed and confirm ratings, revenue & live challenge progress
    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    const ratings = await waitForValidRatings(page, 30_000);
    expect(ratings.excitement).toBeGreaterThan(0);

    await expect
      .poll(async () => readThroughput(page), {
        timeout: 25_000,
        intervals: [500, 750, 1_000],
        message: 'Waiting for Challenge 1 guests to ride opened Wooden Coaster',
      })
      .toBeGreaterThan(0);

    // 5. Pause briefly, unconditionally repay $1,000 loan, and verify exact cash & loan reconciliation
    await closeModalOrDrawer(page, 'inspector-drawer');
    await setSimSpeed(page, 0);
    const cashBeforeRepay = await readHudCash(page);
    expect(
      cashBeforeRepay,
      'Challenge 1 working capital + operating cash must be >= $1,000 for deterministic loan repayment',
    ).toBeGreaterThanOrEqual(1_000);
    await openFinanceModal(page);
    const loanAfterRepay = await repayLoan(page, 1);
    expect(loanAfterRepay).toBe(3_000);
    expect(await readHudCash(page)).toBe(cashBeforeRepay - 1_000);
    await closeModalOrDrawer(page, 'finance-modal');

    // Verify challenge-status-banner reflects live challenge objectives/progress
    await expect(banner).toBeVisible();
    const finalBannerText = (await banner.innerText()).trim();
    expect(
      finalBannerText,
      'challenge-status-banner must display live challenge objective metrics/progress',
    ).toMatch(/excitement|profit|rating|goal|progress|open|complete|bronze|silver|gold|\d/i);
    runtimeErrors.assertZeroErrors('Scenario 3 Challenge 1 Timber Creek Debut');
  });

  test('T4-04: Scenario 4 — Crash & Recovery Lifecycle (Fly-Off Crash -> Alert & Blocked Open -> Reset -> Auto-Complete -> Clean Open)', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await enterSandboxMode(page);

    // 1. Build open-ended coaster that launches train off elevated drop
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.45, 0.48);
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 3 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 2 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
    ]);

    // 2. Open is blocked on open track; Test mode triggers Fly-Off Crash
    await openInspector(page);
    await expect(page.getByTestId('status-open')).toBeDisabled();

    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);

    const resetBtn = page.getByTestId('crash-reset-btn');
    await expect(resetBtn).toBeVisible({ timeout: 25_000 });
    await expect(resetBtn).toBeEnabled();
    await expect(page.getByTestId('status-open')).toBeDisabled();

    // 3. Reset crash, close inspector, and complete circuit with Smart Auto-Complete
    await resetBtn.click();
    await waitAnimationFrames(page, 2);
    await closeModalOrDrawer(page, 'inspector-drawer');

    await autoCompleteCircuit(page);

    // 4. Retest cleanly, verify valid E/I/N ratings & no crash, then Open successfully!
    await setRideStatus(page, 'testing');
    const ratings = await waitForValidRatings(page, 30_000);
    expect(ratings.excitement).toBeGreaterThan(0);
    await expect(page.getByTestId('crash-reset-btn')).toBeHidden();

    await setRideStatus(page, 'open');
    expect(
      await isToggleActive(page.getByTestId('status-open')),
      'Recovered coaster must transition into active open state',
    ).toBe(true);
    await expect(page.getByTestId('crash-reset-btn')).toBeHidden();
    expect(await readRideValue(page)).toBeGreaterThan(0);
    runtimeErrors.assertZeroErrors('Scenario 4 Crash & Recovery Lifecycle');
  });

  test('T4-05: Scenario 5 — iPhone Portrait -> Offline PWA Reload -> Landscape Adaptive Session', async ({
    page,
    context,
    runtimeErrors,
  }) => {
    test.setTimeout(75_000);
    // 1. Start in iPhone Portrait
    await page.setViewportSize({ width: 393, height: 659 });
    await page.goto('/');
    await assertMobileViewportShell(page);
    await assertHudNonOverlapping(page);
    await assertUnobstructedCanvasArea(page, 0.55);

    // Wait for Workbox Service Worker activation AND active page controller before offline transition
    await ensureServiceWorkerControlled(page);

    // 2. Load a starter coaster, open at 4x, set distinctive $5.50 ticket price & flush autosave
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);
    await setRideStatus(page, 'open');
    const initialPrice = await readTicketPrice(page);
    const persistedPrice = 5.5;
    const stepped = await stepTicketPrice(
      page,
      Math.round((persistedPrice - initialPrice) / 0.5),
    );
    expect(stepped).toBeCloseTo(persistedPrice, 2);
    await setSimSpeed(page, 4);
    await closeModalOrDrawer(page, 'inspector-drawer');
    await flushAutosave(page);

    // 3. Go 100% offline and reload via Workbox Service Worker
    try {
      await context.setOffline(true);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 12_000 });
      await expect(page.getByTestId('app-shell')).toBeVisible();
      await assertCanvasNonBlank(page);

      // Verify saved coaster's active open state & $5.50 ticket price persisted across offline reload
      await openInspector(page);
      await expect(page.getByTestId('status-open')).toBeEnabled();
      expect(
        await isToggleActive(page.getByTestId('status-open')),
        'Saved coaster must restore in active open state after offline reload',
      ).toBe(true);
      expect(
        await readTicketPrice(page),
        'Saved custom ticket price ($5.50) must persist across offline reload',
      ).toBeCloseTo(persistedPrice, 2);
      await closeModalOrDrawer(page, 'inspector-drawer');

      // 4. Switch to iPhone 15 Landscape (734x343) while still offline!
      await page.setViewportSize({ width: 734, height: 343 });
      await waitAnimationFrames(page, 3);

      await assertMobileViewportShell(page);
      await assertHudNonOverlapping(page);
      await assertUnobstructedCanvasArea(page, 0.55);
      await assertCanvasNonBlank(page);

      // Verify simulation continues animating cleanly in Landscape offline mode via polling
      await waitForCanvasMotion(page, {
        timeoutMs: 10_000,
        minChangedFraction: 0.001,
        label: 'offline landscape active simulation',
      });
    } finally {
      await context.setOffline(false);
    }

    runtimeErrors.assertZeroErrors('Scenario 5 Portrait -> Offline -> Landscape PWA');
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
