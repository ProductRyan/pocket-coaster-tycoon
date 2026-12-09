import {
  assertCanvasNonBlank,
  assertCanvasVisuallyChanged,
  buildTrackSequence,
  captureCanvasFingerprint,
  closeModalOrDrawer,
  createNewCoaster,
  demolishCoaster,
  diffCanvasFingerprints,
  expect,
  flushAutosave,
  isToggleActive,
  loadStarterBlueprintByPattern,
  openFinanceModal,
  openInspector,
  pinchCanvas,
  placeInitialStation,
  readHudDate,
  readProfitHr,
  readRideValue,
  readThroughput,
  readTicketPrice,
  setRideStatus,
  setSimSpeed,
  stepTicketPrice,
  tapCanvas,
  test,
  waitAnimationFrames,
  waitForCanvasMotion,
  waitForValidRatings,
} from './helpers/mobileTestUtils';

test.describe('Tier 3 — Cross-Feature Pairwise Interactions', () => {
  test('T3-01: Coaster Type x Special Pieces x Ratings (Wooden, Steel Looping, Corkscrew, Hyper/Giga, Inverted)', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await page.goto('/');
    await setSimSpeed(page, 4);

    const archetypePatterns: Array<{ label: string; pattern: RegExp }> = [
      { label: 'wooden', pattern: /wooden|pinewood/i },
      { label: 'steel_looping', pattern: /loop|schwarzkopf/i },
      { label: 'corkscrew', pattern: /corkscrew|arrow/i },
      { label: 'hyper_giga', pattern: /hyper|giga|titan/i },
      { label: 'inverted', pattern: /inverted|raptor/i },
    ];

    const ratedScores: Array<{ label: string; e: number; i: number; n: number }> = [];

    for (const item of archetypePatterns) {
      await loadStarterBlueprintByPattern(page, item.pattern);
      await assertCanvasNonBlank(page);

      await setRideStatus(page, 'testing');
      const ratings = await waitForValidRatings(page, 25_000);

      expect(
        ratings.excitement,
        `${item.label} starter blueprint excitement must be > 2.5`,
      ).toBeGreaterThan(2.5);
      expect(
        ratings.intensity,
        `${item.label} starter blueprint intensity must be > 1.0`,
      ).toBeGreaterThan(1.0);
      expect(
        ratings.nausea,
        `${item.label} starter blueprint nausea must be > 0`,
      ).toBeGreaterThan(0);

      ratedScores.push({
        label: item.label,
        e: ratings.excitement,
        i: ratings.intensity,
        n: ratings.nausea,
      });

      await closeModalOrDrawer(page, 'inspector-drawer');
      await demolishCoaster(page);
    }

    // Verify all 5 archetypes produced non-identical E/I/N profiles (genuine physics + coaster-type formula differentiation)
    const uniqueSignatures = new Set(
      ratedScores.map((r) => `${r.e.toFixed(2)}/${r.i.toFixed(2)}/${r.n.toFixed(2)}`),
    );
    expect(
      uniqueSignatures.size,
      `Expected distinct E/I/N ratings across 5 coaster archetypes, got ${JSON.stringify(ratedScores)}`,
    ).toBeGreaterThanOrEqual(4);
  });

  test('T3-02: Block Brakes x Multi-Train x Throughput & Safe Operation', async ({
    page,
    runtimeErrors,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    // Schwarzkopf Double Loop starter blueprint includes vertical loops & block brakes
    await loadStarterBlueprintByPattern(page, /loop|schwarzkopf/i);

    await openInspector(page);

    // Ensure Block-Sectioned mode is enabled and verify active state
    const blockToggle = page.getByTestId('block-mode-toggle');
    await expect(blockToggle).toBeVisible();
    if (!(await isToggleActive(blockToggle))) {
      await blockToggle.click();
    }
    expect(
      await isToggleActive(blockToggle),
      'block-mode-toggle must be active after enabling Block-Sectioned mode',
    ).toBe(true);

    // Reset to 1 train first, open ride, and measure baseline 1-train throughput
    const trainsDec = page.getByTestId('trains-dec');
    for (let i = 0; i < 4; i++) {
      if (await trainsDec.isDisabled()) break;
      await trainsDec.click();
    }

    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    await waitForValidRatings(page, 25_000);

    await expect
      .poll(async () => readThroughput(page), {
        timeout: 20_000,
        intervals: [500, 750],
        message: 'Waiting for 1-train baseline throughput > 0',
      })
      .toBeGreaterThan(0);

    // Close briefly to add a 2nd train via trains-inc in Block-Sectioned mode, then reopen
    await setRideStatus(page, 'closed');
    const trainsInc = page.getByTestId('trains-inc');
    await expect(
      trainsInc,
      'Multi-block Steel Looping coaster must allow adding a 2nd train',
    ).toBeEnabled();
    await trainsInc.click();
    await expect(
      trainsDec,
      'trains-dec must become enabled after incrementing to >= 2 trains',
    ).toBeEnabled();

    await setRideStatus(page, 'open');

    // Run 2-train block-sectioned operation and verify positive throughput with zero crash
    await expect
      .poll(async () => readThroughput(page), {
        timeout: 25_000,
        intervals: [500, 750],
        message: 'Waiting for 2-train block-sectioned throughput > 0',
      })
      .toBeGreaterThan(0);

    await expect(page.getByTestId('crash-reset-btn')).toBeHidden();
    runtimeErrors.assertZeroErrors('2-train block-sectioned operation');
  });

  test('T3-03: Ticket Pricing x Guest Demand x Profit/hr recovery', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    await waitForValidRatings(page, 25_000);

    // Over-price ticket to $20.00 (> 2x ride value) -> guests reject ride
    const highPrice = await stepTicketPrice(page, 40);
    expect(highPrice).toBeCloseTo(20, 2);

    await expect
      .poll(
        async () =>
          (await page.getByTestId('guest-thoughts-list').innerText()).trim(),
        {
          timeout: 20_000,
          intervals: [500, 750],
          message: 'Waiting for overpriced rejection thought at $20.00',
        },
      )
      .toMatch(/not paying|too expensive|too much|expensive|overpriced/i);

    // Lower ticket price to fair value (~half of ride value, e.g. $2.50 - $4.00)
    const rideValue = await readRideValue(page);
    const targetPrice = Math.max(1.5, Math.min(4.0, Math.floor(rideValue * 0.75 * 2) / 2));
    const stepsDown = Math.round((20 - targetPrice) / 0.5);
    const fairPrice = await stepTicketPrice(page, -stepsDown);
    expect(fairPrice).toBeLessThanOrEqual(rideValue);

    // Boarding resumes and rolling Profit/hr turns positive; refurbish-btn remains accessible
    await expect(page.getByTestId('refurbish-btn')).toBeVisible();
    await expect
      .poll(
        async () => {
          const throughput = await readThroughput(page);
          const profitHr = await readProfitHr(page);
          return throughput > 0 && profitHr > 0;
        },
        {
          timeout: 25_000,
          intervals: [500, 750, 1_000],
          message: 'Waiting for lowered fair ticket price to restore boarding & positive profit/hr',
        },
      )
      .toBe(true);
  });

  test('T3-04: Camera Rotation (0/90/180/270 deg) x Pinch/Zoom x Tap-to-Inspect & Build across all 4 isometric orientations', async ({
    page,
    browserName,
  }) => {
    await page.goto('/');
    await createNewCoaster(page, 'wooden');
    await placeInitialStation(page, 3, 0.5, 0.45);

    // Build across all 4 isometric camera rotations (0°, 90°, 180°, 270°)
    for (let rot = 0; rot < 4; rot++) {
      const beforeRotate = await captureCanvasFingerprint(page);
      await page.getByTestId('cam-rotate-cw').click();
      const afterRotate = await captureCanvasFingerprint(page);
      assertCanvasVisuallyChanged(
        beforeRotate,
        afterRotate,
        0.01,
        `camera rotation step ${(rot + 1) * 90}°`,
      );

      // Place a valid track piece at each camera orientation
      await buildTrackSequence(page, [{ cat: 'basic', piece: 'straight' }]);
      const afterPlace = await captureCanvasFingerprint(page);
      assertCanvasVisuallyChanged(
        afterRotate,
        afterPlace,
        0.001,
        `track piece placement at ${(rot + 1) * 90}°`,
      );
    }

    // Pinch-zoom out (zoom in) and pinch-zoom in (zoom out) using WebKit/Chromium-safe gesture helper
    const beforePinchOut = await captureCanvasFingerprint(page);
    await pinchCanvas(page, 'out', browserName, 8);
    const afterPinchOut = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(beforePinchOut, afterPinchOut, 0.005, '2-finger pinch zoom in');

    await pinchCanvas(page, 'in', browserName, 8);
    const afterPinchIn = await captureCanvasFingerprint(page);
    assertCanvasVisuallyChanged(afterPinchOut, afterPinchIn, 0.005, '2-finger pinch zoom out');

    // Tap-to-Inspect (UX-08): ensure inspector is closed, center on coaster, tap track & verify observable selection/inspect outcome
    await closeModalOrDrawer(page, 'inspector-drawer');
    await page.getByTestId('cam-center').click();
    await waitAnimationFrames(page, 2);
    const beforeTap = await captureCanvasFingerprint(page);
    await tapCanvas(page, 0.5, 0.5);
    await expect
      .poll(
        async () => {
          const inspectorOpen = await page
            .getByTestId('inspector-drawer')
            .isVisible()
            .catch(() => false);
          if (inspectorOpen) return true;
          const afterTap = await captureCanvasFingerprint(page);
          return diffCanvasFingerprints(beforeTap, afterTap).changedFraction >= 0.001;
        },
        {
          timeout: 5_000,
          intervals: [200, 400],
          message:
            'Tap-to-Inspect on centered track must open inspector-drawer or visibly update canvas track selection',
        },
      )
      .toBe(true);
    await assertCanvasNonBlank(page);
  });

  test('T3-05: Simulation Speed (Pause 0x / 1x / 2x / 4x) x Physics & Economy Progression', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    await setRideStatus(page, 'open');
    await setSimSpeed(page, 4);
    await closeModalOrDrawer(page, 'inspector-drawer');

    // Capture live motion at 4x via polling (avoids station-dwell flake)
    await waitForCanvasMotion(page, {
      timeoutMs: 10_000,
      minChangedFraction: 0.001,
      label: 'train animation at 4x speed',
    });

    // Pause simulation (0x) -> train & calendar date must freeze
    await setSimSpeed(page, 0);
    await waitAnimationFrames(page, 2);
    const pausedDate = await readHudDate(page);
    const pausedA = await captureCanvasFingerprint(page);
    await page.waitForTimeout(700);
    const pausedB = await captureCanvasFingerprint(page);
    expect(await readHudDate(page)).toBe(pausedDate);
    // While paused, canvas pixel change must stay minimal (no train travel)
    const pausedDiff = diffCanvasFingerprints(pausedA, pausedB);
    expect(
      pausedDiff.changedFraction,
      `Paused 0x simulation should freeze train animation (changed ${(pausedDiff.changedFraction * 100).toFixed(2)}%)`,
    ).toBeLessThan(0.01);

    // Cycle through 1x -> 2x -> 4x, verifying active speed button states & calendar progression
    await setSimSpeed(page, 1);
    expect(
      await isToggleActive(page.getByTestId('hud-speed-1')),
      'hud-speed-1 must become active when 1x speed is selected',
    ).toBe(true);
    await waitAnimationFrames(page, 2);

    await setSimSpeed(page, 2);
    expect(
      await isToggleActive(page.getByTestId('hud-speed-2')),
      'hud-speed-2 must become active when 2x speed is selected',
    ).toBe(true);
    await waitAnimationFrames(page, 2);

    await setSimSpeed(page, 4);
    await waitForCanvasMotion(page, {
      timeoutMs: 10_000,
      minChangedFraction: 0.001,
      label: 'resumed 4x simulation',
    });

    // Prove hud-date genuinely advances at 4x speed (not a static string)
    await expect
      .poll(async () => readHudDate(page), {
        timeout: 25_000,
        intervals: [500, 1_000, 1_500],
        message: 'Waiting for hud-date calendar clock to advance at 4x simulation speed',
      })
      .not.toBe(pausedDate);
  });

  test('T3-06: Blueprint Export/Import x Local Persistence across full browser page.reload()', async ({
    page,
    runtimeErrors,
  }) => {
    await page.goto('/');
    await loadStarterBlueprintByPattern(page, /wooden|pinewood/i);

    // 1. Exercise Blueprint Export & Import round-trip in Finance Modal FIRST
    // (importing a blueprint creates/selects a new closed coaster with default price)
    await openFinanceModal(page);
    const modal = page.getByTestId('finance-modal');
    const baselineModalText = (await modal.innerText()).trim();
    const exportBtn = page.getByTestId('blueprint-export-btn');
    await expect(exportBtn).toBeVisible();
    await expect(exportBtn).toBeEnabled();
    await exportBtn.click();
    await waitAnimationFrames(page, 2);

    // Capture exported JSON payload by scanning all candidate output/input fields inside finance-modal
    let exportedJson = '';
    const candidateFields = modal.locator('textarea, pre, code, input[type="text"]');
    const fieldCount = await candidateFields.count();
    for (let i = 0; i < fieldCount; i++) {
      const field = candidateFields.nth(i);
      if (!(await field.isVisible().catch(() => false))) continue;
      const tag = await field.evaluate((el) => el.tagName.toLowerCase());
      const content = (
        tag === 'textarea' || tag === 'input'
          ? await field.inputValue()
          : await field.innerText()
      ).trim();
      if (content.startsWith('{') || content.startsWith('[')) {
        exportedJson = content;
        break;
      }
    }

    if (exportedJson.startsWith('{') || exportedJson.startsWith('[')) {
      expect(() => JSON.parse(exportedJson)).not.toThrow();

      // Demolish the existing coaster first so re-importing the same blueprint has zero voxel overlap
      // and leaves a single unambiguous coaster across page.reload()
      await closeModalOrDrawer(page, 'finance-modal');
      await demolishCoaster(page);
      await openFinanceModal(page);

      // Round-trip valid exported JSON back through blueprint-import-btn
      const importBtn = page.getByTestId('blueprint-import-btn');
      await expect(importBtn).toBeVisible();
      let promptHandled = false;
      page.once('dialog', async (dialog) => {
        promptHandled = true;
        await dialog.accept(exportedJson);
      });

      const editableImportField = modal
        .locator('textarea:not([readonly]), input[type="text"]:not([readonly])')
        .first();
      const fallbackImportField = modal.locator('textarea, input[type="text"]').first();
      const importField = (await editableImportField.isVisible().catch(() => false))
        ? editableImportField
        : fallbackImportField;

      if (await importField.isVisible().catch(() => false)) {
        await importField.fill(exportedJson);
        await importBtn.click();
      } else {
        await importBtn.click();
        if (!promptHandled) {
          const revealed = page
            .locator('[data-testid="finance-modal"] textarea, [role="dialog"] textarea')
            .first();
          await expect(revealed).toBeVisible();
          await revealed.fill(exportedJson);
          const confirmBtn = page
            .locator('[data-testid="finance-modal"], [role="dialog"]')
            .locator('button:not([data-testid="blueprint-import-btn"])')
            .filter({ hasText: /import|load|apply|submit|confirm/i })
            .first();
          if (await confirmBtn.isVisible().catch(() => false)) {
            await confirmBtn.click();
          } else {
            await importBtn.click();
          }
        }
      }
      await waitAnimationFrames(page, 2);
    } else {
      // Clipboard-only export: assert observable confirmation feedback appeared
      await expect
        .poll(
          async () => {
            const alerts = (await page.locator('[role="alert"]').allInnerTexts()).join(' ').trim();
            if (alerts.length > 0) return alerts;
            const nowText = (await modal.innerText()).trim();
            return nowText !== baselineModalText ? nowText.replace(baselineModalText, '').trim() : '';
          },
          {
            timeout: 5_000,
            message: 'blueprint-export-btn must display exported JSON payload or confirmation feedback',
          },
        )
        .toMatch(/copied|exported|saved|blueprint|\{/i);
    }
    await closeModalOrDrawer(page, 'finance-modal');

    // 2. THEN open the active coaster and mutate its ticket price to a distinctive $5.50
    await setRideStatus(page, 'open');
    await setSimSpeed(page, 2);
    const initialPrice = await readTicketPrice(page);
    const targetPersistedPrice = 5.5;
    const steppedPrice = await stepTicketPrice(
      page,
      Math.round((targetPersistedPrice - initialPrice) / 0.5),
    );
    expect(steppedPrice).toBeCloseTo(targetPersistedPrice, 2);
    await closeModalOrDrawer(page, 'inspector-drawer');

    // 3. Flush autosave cleanly before reloading
    await flushAutosave(page);

    // Full browser reload -> saved park, open state & distinctive $5.50 ticket price must restore
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('app-shell')).toBeVisible();
    await assertCanvasNonBlank(page);

    await openInspector(page);
    await expect(page.getByTestId('status-closed')).toBeVisible();
    await expect(page.getByTestId('status-open')).toBeEnabled();
    expect(
      await isToggleActive(page.getByTestId('status-open')),
      'Persisted ride must restore in active open state after page.reload()',
    ).toBe(true);
    expect(
      await readTicketPrice(page),
      'Persisted custom ticket price ($5.50) must survive page.reload()',
    ).toBeCloseTo(targetPersistedPrice, 2);

    runtimeErrors.assertZeroErrors('blueprint export/import & local reload persistence');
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
