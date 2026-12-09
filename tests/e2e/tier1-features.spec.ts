import {
  ALL_CHALLENGE_IDS,
  ALL_COASTER_TYPE_IDS,
  VERBAL_RATING_BAND_RE,
  assertCanvasNonBlank,
  assertCanvasVisuallyChanged,
  assertHudNonOverlapping,
  assertMobileViewportShell,
  assertTouchTargetsMinSize,
  assertUnobstructedCanvasArea,
  autoCompleteCircuit,
  borrowLoan,
  buildTrackSequence,
  captureCanvasFingerprint,
  closeModalOrDrawer,
  createNewCoaster,
  demolishCoaster,
  expect,
  findStarterBlueprintByPattern,
  getStarterBlueprints,
  isToggleActive,
  loadStarterBlueprintByPattern,
  openChallengeHub,
  openCoasterPicker,
  openFinanceModal,
  openInspector,
  panCanvas,
  placeInitialStation,
  readHudCash,
  readHudProfitHr,
  readLoanBalance,
  readProfitHr,
  readRideValue,
  readTelemetry,
  readThroughput,
  readTicketPrice,
  repayLoan,
  setRideStatus,
  setSimSpeed,
  startChallenge,
  stepTicketPrice,
  test,
  undoPiece,
  verifyPwaManifestIconsAndOffline,
  waitAnimationFrames,
  waitForCanvasMotion,
  waitForValidRatings,
} from './helpers/mobileTestUtils';

// ===========================================================================
// Tier 1A — Permanent PWA, Viewport, Safe-Area & Safari Audio Invariants
// (Executable live against both M1 shell and M5 full integration)
// ===========================================================================

test.describe('Tier 1A — PWA Shell, Viewport & Safari Audio', () => {
  test('T1-01: PWA manifest, PNG/SVG icons, Workbox Service Worker activation & 100% offline reload boot', async ({
    page,
    context,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('app-shell')).toBeVisible();

    await verifyPwaManifestIconsAndOffline(page, context);

    await expect(page.getByTestId('top-hud')).toBeVisible();
    runtimeErrors.assertZeroErrors('PWA manifest, icons & offline SW boot');
  });

  test('T1-02: iPhone Safari viewport (100dvh), safe-area #12263a shell, zero horizontal overflow & >=44px thumb touch targets', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await assertMobileViewportShell(page);
    await expect(page.getByTestId('top-hud')).toBeVisible();

    await assertTouchTargetsMinSize(page, ['hud-mute-btn'], 44);
    await assertTouchTargetsMinSize(page, '[data-testid="top-hud"] button', 44);

    runtimeErrors.assertZeroErrors('mobile viewport shell & touch target audit');
  });

  test('T1-03: Safari-safe audio mute toggle (hud-mute-btn) & local persistence across reload', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    const muteBtn = page.getByTestId('hud-mute-btn');
    await expect(muteBtn).toBeVisible();

    const initialPressed = await isToggleActive(muteBtn);

    // Toggle mute state via real user click (triggers Safari AudioContext unlock + guarded haptics)
    await muteBtn.click();
    const toggledState = !initialPressed;
    await expect
      .poll(async () => isToggleActive(page.getByTestId('hud-mute-btn')), {
        timeout: 4_000,
        message: 'hud-mute-btn active state must toggle on click',
      })
      .toBe(toggledState);

    // Reload and verify local persistence retains the updated mute preference
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('hud-mute-btn')).toBeVisible();
    await expect
      .poll(async () => isToggleActive(page.getByTestId('hud-mute-btn')), {
        timeout: 4_000,
        message: 'hud-mute-btn persisted state must survive page.reload()',
      })
      .toBe(toggledState);

    // Toggle back to initial state and verify cleanly
    await page.getByTestId('hud-mute-btn').click();
    await expect
      .poll(async () => isToggleActive(page.getByTestId('hud-mute-btn')), {
        timeout: 4_000,
        message: 'hud-mute-btn must toggle back to initial state',
      })
      .toBe(initialPressed);

    runtimeErrors.assertZeroErrors('Safari Web Audio & haptics toggle');
  });
});

// ===========================================================================
// Tier 1B — Isometric Canvas, 5 Coasters, Building, Physics, Economy & Modes
// ===========================================================================

test.describe('Tier 1B — Isometric Canvas, 5 Coasters, Building, Physics, Economy & Modes', () => {
  test('T1-04: Rotatable Isometric 2.5D Canvas renders non-blank terrain & responds visually to rotate, zoom, height marks, center & 1-finger pan', async ({
    page,
  }) => {
    await page.goto('/');
    await assertHudNonOverlapping(page);
    await assertUnobstructedCanvasArea(page, 0.55);

    await assertTouchTargetsMinSize(
      page,
      [
        'cam-rotate-cw',
        'cam-rotate-ccw',
        'cam-zoom-in',
        'cam-zoom-out',
        'cam-follow-train',
        'cam-height-marks',
        'cam-center',
      ],
      44,
    );

    const baseline = await assertCanvasNonBlank(page);

    // 90° CW rotation visibly changes rendered isometric projection
    await page.getByTestId('cam-rotate-cw').click();
    const afterCw = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(baseline, afterCw, 0.01, '90° CW rotation');

    // 90° CCW rotation visibly changes canvas back
    await page.getByTestId('cam-rotate-ccw').click();
    const afterCcw = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterCw, afterCcw, 0.01, '90° CCW rotation');

    // Zoom in & Zoom out
    await page.getByTestId('cam-zoom-in').click();
    await page.getByTestId('cam-zoom-in').click();
    const afterZoomIn = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterCcw, afterZoomIn, 0.01, 'zoom in');

    await page.getByTestId('cam-zoom-out').click();
    await page.getByTestId('cam-zoom-out').click();
    const afterZoomOut = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterZoomIn, afterZoomOut, 0.01, 'zoom out');

    // Height markers toggle updates active state cleanly
    const heightMarksBtn = page.getByTestId('cam-height-marks');
    const initialHeightMarks = await isToggleActive(heightMarksBtn);
    await heightMarksBtn.click();
    await waitAnimationFrames(page, 2);
    expect(
      await isToggleActive(heightMarksBtn),
      'cam-height-marks toggle state must flip on click',
    ).toBe(!initialHeightMarks);

    const beforePan = await captureCanvasFingerprint(page);
    await panCanvas(page, { x: 0.65, y: 0.45 }, { x: 0.3, y: 0.45 }, 10);
    const afterPan = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(beforePan, afterPan, 0.01, '1-finger canvas pan');

    await page.getByTestId('cam-center').click();
    const afterCenter = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterPan, afterCenter, 0.01, 'center camera');
  });

  test('T1-05: Coaster Picker exposes all 5 classic RCT coaster types with distinct specs and costs', async ({
    page,
  }) => {
    await page.goto('/');
    await openCoasterPicker(page);

    const cardTexts = new Map<string, string>();
    for (const typeId of ALL_COASTER_TYPE_IDS) {
      const btn = page.getByTestId(`select-coaster-${typeId}`);
      await expect(btn, `Coaster card select-coaster-${typeId} must be visible`).toBeVisible();
      const text = (await btn.innerText()).trim();
      expect(text.length, `Coaster card ${typeId} should show name & specs`).toBeGreaterThan(5);
      // Expect visible dollar price tag for distinct costing
      expect(text, `Coaster card ${typeId} should show price/cost`).toMatch(/\$\d+/);
      cardTexts.set(typeId, text);
    }

    // All 5 coaster cards must have distinct descriptions/specs/costs
    expect(new Set(cardTexts.values()).size).toBe(5);

    // Selecting a coaster closes the picker and prepares the build dock
    await page.getByTestId('select-coaster-steel_looping').click();
    await expect(page.getByTestId('coaster-picker-modal')).toBeHidden();
    await expect(page.getByTestId('bottom-build-dock')).toBeVisible();
  });

  test('T1-06: Piece-by-piece coaster building via Bottom Build Dock (Station, Slopes, Banked Turns, Vertical Loop, Chain Lift, Brakes, Block Brakes, Undo, Auto-Complete & Demolish)', async ({
    page,
  }) => {
    await page.goto('/');
    await createNewCoaster(page, 'steel_looping');

    // Audit thumb-zone Bottom Build Dock touch targets (>=44px & in-viewport)
    await assertTouchTargetsMinSize(
      page,
      [
        'dock-place-btn',
        'dock-undo-btn',
        'dock-demolish-btn',
        'dock-autocomplete-btn',
        'dock-chain-toggle',
        'cat-basic',
        'cat-slopes',
        'cat-turns',
        'cat-bank',
        'cat-special',
      ],
      44,
    );

    const beforeBuild = await captureCanvasFingerprint(page);
    await placeInitialStation(page, 3, 0.5, 0.45);

    // Build climb with chain lift, banked turn (cat-bank), drop, vertical loop (cat-special), brakes & block brakes
    await buildTrackSequence(page, [
      { cat: 'slopes', piece: 'flat_to_up1', chain: true },
      { cat: 'slopes', piece: 'up1', chain: true, count: 3 },
      { cat: 'slopes', piece: 'up1_to_flat', chain: true },
      { cat: 'bank', piece: 'flat_to_bank_r', chain: false },
      { cat: 'bank', piece: 'turn_med_bank_r', chain: false },
      { cat: 'bank', piece: 'bank_r_to_flat', chain: false },
      { cat: 'slopes', piece: 'flat_to_down1', chain: false },
      { cat: 'slopes', piece: 'down1', chain: false, count: 3 },
      { cat: 'slopes', piece: 'down1_to_flat', chain: false },
      { cat: 'turns', piece: 'turn_med_r', chain: false },
      { cat: 'special', piece: 'loop_l', chain: false },
      { cat: 'basic', piece: 'brakes', chain: false },
      { cat: 'basic', piece: 'block_brakes', chain: false },
      { cat: 'basic', piece: 'straight', chain: false },
    ]);

    const afterBuild = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(beforeBuild, afterBuild, 0.005, 'piece-by-piece track placement');

    // Undo removes the last straight piece cleanly
    await undoPiece(page, 1);
    const afterUndo = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterBuild, afterUndo, 0.001, 'undo last track piece');

    // Smart Auto-Complete closes circuit back to station, unlocking Open mode
    await autoCompleteCircuit(page);
    await openInspector(page);
    await expect(page.getByTestId('status-open')).toBeEnabled();
    await closeModalOrDrawer(page, 'inspector-drawer');

    // Demolish removes the coaster cleanly
    const beforeDemolish = await captureCanvasFingerprint(page);
    await demolishCoaster(page);
    const afterDemolish = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(beforeDemolish, afterDemolish, 0.005, 'demolish coaster');
  });

  test('T1-07: Ride Test & Open simulation mode — live train motion, follow-train lock, speed/G readouts, numeric E/I/N ratings & OpenRCT2 verbal bands', async ({
    page,
  }) => {
    await page.goto('/');
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    await setRideStatus(page, 'testing');
    await setSimSpeed(page, 4);

    // Verify animated train causes canvas frames to change over time (polling avoids station-dwell flake)
    await closeModalOrDrawer(page, 'inspector-drawer');
    await waitForCanvasMotion(page, {
      timeoutMs: 10_000,
      minChangedFraction: 0.001,
      label: 'live animated test train',
    });

    // Exercise cam-follow-train camera lock while train is actively moving
    const followBtn = page.getByTestId('cam-follow-train');
    await expect(followBtn).toBeVisible();
    const initialFollow = await isToggleActive(followBtn);
    await followBtn.click();
    expect(
      await isToggleActive(followBtn),
      'cam-follow-train active state must toggle on click',
    ).toBe(!initialFollow);
    await waitForCanvasMotion(page, {
      timeoutMs: 8_000,
      minChangedFraction: 0.001,
      label: 'follow-train camera motion',
    });
    await followBtn.click();

    // Poll live telemetry until train is moving with realistic non-zero speed & vertical G
    await openInspector(page);
    await expect
      .poll(
        async () => {
          const t = await readTelemetry(page);
          return t.speed > 0 && t.vertG > 0.2 && Number.isFinite(t.latG);
        },
        {
          timeout: 15_000,
          intervals: [250, 400, 600],
          message: 'Waiting for live train telemetry with speed > 0 and vertG > 0.2',
        },
      )
      .toBe(true);

    const ratings = await waitForValidRatings(page, 25_000);
    expect(ratings.excitement).toBeGreaterThan(0);
    expect(ratings.intensity).toBeGreaterThan(0);
    expect(ratings.nausea).toBeGreaterThan(0);
    expect(ratings.excitementText).toMatch(VERBAL_RATING_BAND_RE);
    expect(ratings.intensityText).toMatch(VERBAL_RATING_BAND_RE);
    expect(ratings.nauseaText).toMatch(VERBAL_RATING_BAND_RE);

    // Transition to Open mode cleanly
    await setRideStatus(page, 'open');
    await expect(page.getByTestId('ride-value')).toBeVisible();
    expect(await readRideValue(page)).toBeGreaterThan(0);
  });

  test('T1-08: Business & Economy controls — Ticket Price $0.50 stepper, Ride Value/Age/Refurbish/Profit/Throughput, Pre-Open Refund, Guest Thoughts & Finance Modal $1,000 Loan borrow/repay', async ({
    page,
  }) => {
    await page.goto('/');
    // Launch Challenge 1 so cash ($7,000) & bank loan ($2,000) are finite and reconciled
    await startChallenge(page, 'ch1_timber_creek');
    // Pause simulation so weekly loan interest ticks never race exact cash reconciliation
    await setSimSpeed(page, 0);

    // Finance Modal: verify $1,000 borrow and $1,000 repay reconcile exactly with hud-cash
    const initialCash = await readHudCash(page);
    expect(initialCash).toBeGreaterThanOrEqual(6_500);

    await openFinanceModal(page);
    const initialLoan = await readLoanBalance(page);
    expect(initialLoan).toBe(2_000);

    const afterBorrowLoan = await borrowLoan(page, 1);
    expect(afterBorrowLoan).toBe(initialLoan + 1_000);
    expect(await readHudCash(page)).toBe(initialCash + 1_000);

    const afterRepayLoan = await repayLoan(page, 1);
    expect(afterRepayLoan).toBe(initialLoan);
    expect(await readHudCash(page)).toBe(initialCash);
    await closeModalOrDrawer(page, 'finance-modal');

    // ECON-02: Verify pre-open construction deduction, undo refund & 100% pre-open demolish refund
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.5, 0.45);
    await buildTrackSequence(page, [{ cat: 'basic', piece: 'straight' }]);
    const cashAfterBuild = await readHudCash(page);
    expect(cashAfterBuild, 'Placing coaster pieces must deduct cash').toBeLessThan(initialCash);

    await undoPiece(page, 1);
    const cashAfterUndo = await readHudCash(page);
    expect(cashAfterUndo, 'Undoing a piece must refund its cost').toBeGreaterThan(cashAfterBuild);

    await demolishCoaster(page);
    expect(
      await readHudCash(page),
      'Demolishing a never-opened coaster must refund 100% of construction cost (ECON-02)',
    ).toBe(initialCash);

    // Load a closed wooden coaster in Sandbox to exercise Inspector economy, hud-profit-hr, refurbish & guests
    await openChallengeHub(page);
    await page.getByTestId('mode-sandbox-btn').click();
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    await waitForValidRatings(page, 25_000);

    // Ticket price $0.50 stepper accuracy
    const startPrice = await readTicketPrice(page);
    const incPrice = await stepTicketPrice(page, 1);
    expect(incPrice).toBeCloseTo(startPrice + 0.5, 2);
    const decPrice = await stepTicketPrice(page, -1);
    expect(decPrice).toBeCloseTo(startPrice, 2);

    // Verify Ride Value, Ride Age, Refurbish button & Top HUD profit/hr readout are exposed
    const rideVal = await readRideValue(page);
    expect(rideVal).toBeGreaterThan(0);
    await expect(page.getByTestId('ride-age')).toBeVisible();
    await expect(page.getByTestId('ride-age')).not.toHaveText('');
    await expect(page.getByTestId('refurbish-btn')).toBeVisible();
    await expect(page.getByTestId('hud-profit-hr')).toBeVisible();

    await expect
      .poll(
        async () => {
          const throughput = await readThroughput(page);
          const profit = await readProfitHr(page);
          const parkProfitHr = await readHudProfitHr(page);
          const thoughts = (
            await page.getByTestId('guest-thoughts-list').innerText()
          ).trim();
          return (
            throughput > 0 &&
            profit > 0 &&
            Number.isFinite(parkProfitHr) &&
            thoughts.length > 0
          );
        },
        {
          timeout: 25_000,
          intervals: [500, 750, 1_000],
          message:
            'Waiting for guests to board, generate positive throughput/profit & populate guest-thoughts-list',
        },
      )
      .toBe(true);
  });

  test('T1-09: Game Modes — Unlimited Sandbox with >=5 starter blueprints & Challenge Hub exposing all 6 curated RCT challenges', async ({
    page,
  }) => {
    await page.goto('/');

    // Challenge Hub exposes Sandbox button + all 6 curated challenges
    await openChallengeHub(page);
    await expect(page.getByTestId('mode-sandbox-btn')).toBeVisible();

    for (const challengeId of ALL_CHALLENGE_IDS) {
      const card = page.getByTestId(`challenge-card-${challengeId}`);
      await expect(
        card,
        `Challenge card challenge-card-${challengeId} must be visible`,
      ).toBeVisible();
      const text = (await card.innerText()).trim();
      expect(text.length, `Challenge card ${challengeId} must show goals/metadata`).toBeGreaterThan(10);
    }

    // Enter Unlimited Sandbox and verify >= 5 built-in starter blueprints (1 per classic type)
    await page.getByTestId('mode-sandbox-btn').click();
    await expect(page.getByTestId('challenge-hub-modal')).toBeHidden();

    await openCoasterPicker(page);
    const blueprints = getStarterBlueprints(page);
    const count = await blueprints.count();
    expect(
      count,
      `Expected >= 5 built-in starter blueprints, found ${count}`,
    ).toBeGreaterThanOrEqual(5);

    for (const pattern of [
      /wooden|pinewood/i,
      /loop|schwarzkopf/i,
      /corkscrew|arrow/i,
      /hyper|giga|titan/i,
      /inverted|raptor/i,
    ]) {
      const matching = await findStarterBlueprintByPattern(page, pattern);
      await expect(
        matching,
        `Expected starter blueprint matching ${pattern.toString()}`,
      ).toBeVisible();
    }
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
