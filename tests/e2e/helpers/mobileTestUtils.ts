import {
  test as base,
  expect,
  type BrowserContext,
  type ConsoleMessage,
  type Locator,
  type Page,
} from '@playwright/test';

// ---------------------------------------------------------------------------
// Canonical Opaque-Box Contract Types (mirroring PROJECT.md § Interface Contracts #3)
// Zero imports from src/ — strictly opaque-box!
// ---------------------------------------------------------------------------

export type CoasterTypeId =
  | 'wooden'
  | 'steel_looping'
  | 'corkscrew'
  | 'hyper_giga'
  | 'inverted';

export type PieceCategory = 'basic' | 'slopes' | 'turns' | 'bank' | 'special';

export type ChallengeId =
  | 'ch1_timber_creek'
  | 'ch2_loop_rush'
  | 'ch3_tight_corkscrew'
  | 'ch4_skyline_hyper'
  | 'ch5_inverted_precision'
  | 'ch6_tycoon_empire';

export type RideStatus = 'closed' | 'testing' | 'open';

export type SimSpeed = 0 | 1 | 2 | 4;

export interface TrackBuildStep {
  cat?: PieceCategory;
  piece: string;
  chain?: boolean;
  count?: number;
}

export interface RuntimeErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  clear(): void;
  assertZeroErrors(contextLabel?: string): void;
}

export interface CanvasFingerprint {
  width: number;
  height: number;
  gridSize: number;
  rgba: number[];
  distinctQuantizedColors: number;
  luminanceVariance: number;
  nonEmptyPixelFraction: number;
}

export interface CanvasDiffResult {
  changedCount: number;
  totalSamples: number;
  changedFraction: number;
  meanAbsDiff: number;
}

export interface RideRatingsReading {
  excitement: number;
  intensity: number;
  nausea: number;
  excitementText: string;
  intensityText: string;
  nauseaText: string;
}

export interface RideTelemetryReading {
  speed: number;
  vertG: number;
  latG: number;
}

export const ALL_COASTER_TYPE_IDS: readonly CoasterTypeId[] = [
  'wooden',
  'steel_looping',
  'corkscrew',
  'hyper_giga',
  'inverted',
] as const;

export const ALL_CHALLENGE_IDS: readonly ChallengeId[] = [
  'ch1_timber_creek',
  'ch2_loop_rush',
  'ch3_tight_corkscrew',
  'ch4_skyline_hyper',
  'ch5_inverted_precision',
  'ch6_tycoon_empire',
] as const;

export const VERBAL_RATING_BAND_RE =
  /\b(Low|Medium|High|Very High|Extreme|Ultra-Extreme)\b/i;

// ---------------------------------------------------------------------------
// Automatic Zero Console/Page Error Test Fixture
// ---------------------------------------------------------------------------

export const test = base.extend<{ runtimeErrors: RuntimeErrorTracker }>({
  runtimeErrors: [
    async ({ page }, use, testInfo) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];

      const onConsole = (msg: ConsoleMessage): void => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      };

      const onPageError = (err: Error): void => {
        pageErrors.push(`${err.name}: ${err.message}`);
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      const tracker: RuntimeErrorTracker = {
        consoleErrors,
        pageErrors,
        clear(): void {
          consoleErrors.length = 0;
          pageErrors.length = 0;
        },
        assertZeroErrors(contextLabel = 'runtime'): void {
          expect(
            pageErrors,
            `Unexpected pageerror(s) during ${contextLabel}: ${pageErrors.join(' | ')}`,
          ).toEqual([]);
          expect(
            consoleErrors,
            `Unexpected console.error(s) during ${contextLabel}: ${consoleErrors.join(' | ')}`,
          ).toEqual([]);
        },
      };

      await use(tracker);

      page.off('console', onConsole);
      page.off('pageerror', onPageError);

      if (testInfo.status === testInfo.expectedStatus) {
        tracker.assertZeroErrors(`teardown (${testInfo.title})`);
      }
    },
    { auto: true },
  ],
});

export { expect };

// ---------------------------------------------------------------------------
// Mobile Viewport, Safe-Area, Touch Target & HUD Ergonomics Helpers
// ---------------------------------------------------------------------------

export async function assertMobileViewportShell(page: Page): Promise<void> {
  const meta = await page.evaluate(() => {
    const vpMeta =
      document
        .querySelector('meta[name="viewport"]')
        ?.getAttribute('content') ?? '';
    const webAppCapable =
      document
        .querySelector('meta[name="apple-mobile-web-app-capable"]')
        ?.getAttribute('content') ?? '';
    const themeColor =
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content') ?? '';
    const htmlStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    return {
      vpMeta,
      webAppCapable,
      themeColor,
      htmlOverscroll: htmlStyle.overscrollBehavior,
      htmlOverscrollY: htmlStyle.overscrollBehaviorY,
      bodyOverscroll: bodyStyle.overscrollBehavior,
      htmlBg: htmlStyle.backgroundColor,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
    };
  });

  expect(meta.vpMeta, 'viewport meta must specify width=device-width').toContain(
    'width=device-width',
  );
  expect(
    meta.vpMeta,
    'viewport meta must specify viewport-fit=cover for iPhone safe areas',
  ).toContain('viewport-fit=cover');
  expect(
    meta.webAppCapable.toLowerCase(),
    'apple-mobile-web-app-capable must be yes',
  ).toBe('yes');
  expect(
    meta.themeColor.toLowerCase(),
    'theme-color must match #12263a top shell background',
  ).toBe('#12263a');

  const overscrollCombined = `${meta.htmlOverscroll} ${meta.htmlOverscrollY} ${meta.bodyOverscroll}`;
  expect(
    overscrollCombined,
    'overscroll-behavior: none must be enforced to prevent iOS Safari bounce',
  ).toContain('none');

  expect(
    meta.htmlBg,
    'html background-color must synchronously match #12263a (rgb(18, 38, 58))',
  ).toBe('rgb(18, 38, 58)');

  expect(
    meta.docScrollWidth,
    `documentElement horizontal overflow (${meta.docScrollWidth} > ${meta.innerWidth})`,
  ).toBeLessThanOrEqual(meta.innerWidth + 1);
  expect(
    meta.bodyScrollWidth,
    `body horizontal overflow (${meta.bodyScrollWidth} > ${meta.innerWidth})`,
  ).toBeLessThanOrEqual(meta.innerWidth + 1);

  const shell = page.getByTestId('app-shell');
  await expect(shell).toBeVisible();
  const box = await shell.boundingBox();
  expect(box, 'app-shell must have a valid bounding box').not.toBeNull();
  const vp = page.viewportSize();
  expect(vp, 'page viewportSize must be available').not.toBeNull();
  if (box && vp) {
    expect(box.width, 'app-shell width must not exceed viewport').toBeLessThanOrEqual(
      vp.width + 1,
    );
    expect(box.height, 'app-shell height must fit 100dvh viewport').toBeLessThanOrEqual(
      vp.height + 1,
    );
    expect(box.height, 'app-shell height must fill 100dvh viewport').toBeGreaterThanOrEqual(
      vp.height - 2,
    );
  }
}

export async function assertTouchTargetsMinSize(
  page: Page,
  targets: readonly string[] | string,
  minPx = 44,
): Promise<void> {
  const vp = page.viewportSize();
  expect(vp, 'viewportSize required for touch target audit').not.toBeNull();
  const vpWidth = vp ? vp.width : 393;
  const vpHeight = vp ? vp.height : 659;

  const threshold = minPx - 0.5;

  if (typeof targets !== 'string') {
    expect(targets.length, 'targets list must be non-empty').toBeGreaterThan(0);
    for (const testId of targets) {
      const loc = page.getByTestId(testId);
      await expect(loc, `Touch target ${testId} must be visible`).toBeVisible();
      const box = await loc.boundingBox();
      expect(box, `Touch target ${testId} must have a bounding box`).not.toBeNull();
      if (box) {
        expect(
          box.width,
          `Touch target ${testId} width ${box.width}px < ${threshold}px`,
        ).toBeGreaterThanOrEqual(threshold);
        expect(
          box.height,
          `Touch target ${testId} height ${box.height}px < ${threshold}px`,
        ).toBeGreaterThanOrEqual(threshold);
        expect(
          box.x,
          `Touch target ${testId} clips left edge (${box.x})`,
        ).toBeGreaterThanOrEqual(-1);
        expect(
          box.y,
          `Touch target ${testId} clips top edge (${box.y})`,
        ).toBeGreaterThanOrEqual(-1);
        expect(
          box.x + box.width,
          `Touch target ${testId} clips right edge (${box.x + box.width} > ${vpWidth})`,
        ).toBeLessThanOrEqual(vpWidth + 1);
        expect(
          box.y + box.height,
          `Touch target ${testId} clips bottom edge (${box.y + box.height} > ${vpHeight})`,
        ).toBeLessThanOrEqual(vpHeight + 1);
      }
      const touchAction = await loc.evaluate(
        (el) => getComputedStyle(el).touchAction,
      );
      expect(
        touchAction === 'manipulation' || touchAction === 'none',
        `Touch target ${testId} touch-action must be 'manipulation' or 'none', got '${touchAction}'`,
      ).toBe(true);
    }
    return;
  }

  const matches = page.locator(targets);
  const count = await matches.count();
  expect(count, `Selector "${targets}" matched 0 elements`).toBeGreaterThan(0);

  let checkedCount = 0;
  for (let i = 0; i < count; i++) {
    const loc = matches.nth(i);
    if (!(await loc.isVisible())) continue;
    const box = await loc.boundingBox();
    if (!box) continue;
    // Skip elements currently scrolled completely outside viewport in scrollable containers
    if (
      box.y + box.height <= 0 ||
      box.y >= vpHeight ||
      box.x + box.width <= 0 ||
      box.x >= vpWidth
    ) {
      continue;
    }
    checkedCount++;
    expect(
      box.width,
      `Matched control #${i} width ${box.width}px < ${threshold}px`,
    ).toBeGreaterThanOrEqual(threshold);
    expect(
      box.height,
      `Matched control #${i} height ${box.height}px < ${threshold}px`,
    ).toBeGreaterThanOrEqual(threshold);
    expect(
      box.x,
      `Matched control #${i} clips left edge (${box.x})`,
    ).toBeGreaterThanOrEqual(-1);
    expect(
      box.y,
      `Matched control #${i} clips top edge (${box.y})`,
    ).toBeGreaterThanOrEqual(-1);
    expect(
      box.x + box.width,
      `Matched control #${i} clips right edge (${box.x + box.width} > ${vpWidth})`,
    ).toBeLessThanOrEqual(vpWidth + 1);
    expect(
      box.y + box.height,
      `Matched control #${i} clips bottom edge (${box.y + box.height} > ${vpHeight})`,
    ).toBeLessThanOrEqual(vpHeight + 1);
    const touchAction = await loc.evaluate(
      (el) => getComputedStyle(el).touchAction,
    );
    expect(
      touchAction === 'manipulation' || touchAction === 'none',
      `Matched control #${i} touch-action must be 'manipulation' or 'none', got '${touchAction}'`,
    ).toBe(true);
  }

  expect(
    checkedCount,
    `Selector "${targets}" had 0 visible in-viewport controls`,
  ).toBeGreaterThan(0);
}

export async function assertUnobstructedCanvasArea(
  page: Page,
  minFraction = 0.55,
): Promise<number> {
  const canvas = page.getByTestId('iso-canvas');
  await expect(canvas).toBeVisible();

  const metrics = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="iso-canvas"]',
    ) as HTMLCanvasElement | null;
    if (!el) {
      return null;
    }
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const grid = 32;
    let canvasHits = 0;
    const total = grid * grid;

    for (let gy = 0; gy < grid; gy++) {
      const py = ((gy + 0.5) * vh) / grid;
      for (let gx = 0; gx < grid; gx++) {
        const px = ((gx + 0.5) * vw) / grid;
        const topEl = document.elementFromPoint(px, py);
        if (topEl === el) {
          canvasHits++;
        }
      }
    }

    return {
      touchAction: style.touchAction,
      width: rect.width,
      height: rect.height,
      fraction: canvasHits / total,
    };
  });

  expect(metrics, 'iso-canvas element must exist in DOM').not.toBeNull();
  const resolved = metrics!;
  expect(
    resolved.touchAction,
    'iso-canvas must enforce touch-action: none to prevent Safari gesture zoom/pan conflicts',
  ).toBe('none');
  expect(resolved.width, 'iso-canvas width must be > 0').toBeGreaterThan(0);
  expect(resolved.height, 'iso-canvas height must be > 0').toBeGreaterThan(0);
  expect(
    resolved.fraction,
    `Unobstructed canvas area ${(resolved.fraction * 100).toFixed(1)}% < required ${(minFraction * 100).toFixed(0)}%`,
  ).toBeGreaterThanOrEqual(minFraction);

  return resolved.fraction;
}

export async function assertHudNonOverlapping(page: Page): Promise<void> {
  const vp = page.viewportSize();
  expect(vp).not.toBeNull();
  const vpWidth = vp ? vp.width : 393;
  const vpHeight = vp ? vp.height : 659;

  const topHud = page.getByTestId('top-hud');
  const bottomDock = page.getByTestId('bottom-build-dock');
  await expect(topHud).toBeVisible();
  await expect(bottomDock).toBeVisible();

  const topBox = await topHud.boundingBox();
  const dockBox = await bottomDock.boundingBox();
  expect(topBox, 'top-hud bounding box missing').not.toBeNull();
  expect(dockBox, 'bottom-build-dock bounding box missing').not.toBeNull();

  if (topBox && dockBox) {
    expect(topBox.x).toBeGreaterThanOrEqual(-1);
    expect(topBox.y).toBeGreaterThanOrEqual(-1);
    expect(topBox.x + topBox.width).toBeLessThanOrEqual(vpWidth + 1);
    expect(topBox.y + topBox.height).toBeLessThanOrEqual(vpHeight + 1);

    expect(dockBox.x).toBeGreaterThanOrEqual(-1);
    expect(dockBox.y).toBeGreaterThanOrEqual(-1);
    expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(vpWidth + 1);
    expect(dockBox.y + dockBox.height).toBeLessThanOrEqual(vpHeight + 1);

    const horizontalOverlap =
      topBox.x < dockBox.x + dockBox.width - 1 &&
      topBox.x + topBox.width > dockBox.x + 1;
    const verticalOverlap =
      topBox.y < dockBox.y + dockBox.height - 1 &&
      topBox.y + topBox.height > dockBox.y + 1;

    expect(
      horizontalOverlap && verticalOverlap,
      `top-hud (${JSON.stringify(topBox)}) overlaps bottom-build-dock (${JSON.stringify(dockBox)})`,
    ).toBe(false);
  }
}

// ---------------------------------------------------------------------------
// Canvas Visual Fingerprinting & Diff Helpers (WebKit 27.2 + Chromium 159)
// ---------------------------------------------------------------------------

export async function waitAnimationFrames(
  page: Page,
  count = 2,
): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let remaining = Math.max(1, frames);
        const tick = (): void => {
          remaining--;
          if (remaining <= 0) {
            resolve();
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
}

export async function captureCanvasFingerprint(
  page: Page,
  gridSize = 48,
): Promise<CanvasFingerprint> {
  await expect(page.getByTestId('iso-canvas')).toBeVisible();
  await waitAnimationFrames(page, 2);

  const fp = await page.evaluate((grid) => {
    const canvas = document.querySelector(
      '[data-testid="iso-canvas"]',
    ) as HTMLCanvasElement | null;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      return null;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    const w = canvas.width;
    const h = canvas.height;
    const bgData = ctx.getImageData(0, 0, 1, 1).data;
    const rgba: number[] = [];
    const colors = new Set<number>();
    const luminances: number[] = [];

    const bgR = bgData[0] ?? 0;
    const bgG = bgData[1] ?? 0;
    const bgB = bgData[2] ?? 0;
    let nonEmptyCount = 0;

    for (let iy = 0; iy < grid; iy++) {
      const py = Math.min(h - 1, Math.floor(((iy + 0.5) * h) / grid));
      const rowData = ctx.getImageData(0, py, w, 1).data;
      for (let ix = 0; ix < grid; ix++) {
        const px = Math.min(w - 1, Math.floor(((ix + 0.5) * w) / grid));
        const idx = px * 4;
        const r = rowData[idx] ?? 0;
        const g = rowData[idx + 1] ?? 0;
        const b = rowData[idx + 2] ?? 0;
        const a = rowData[idx + 3] ?? 0;

        rgba.push(r, g, b, a);
        const q = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        colors.add(q);

        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        luminances.push(lum);

        const diffFromBg = Math.max(
          Math.abs(r - bgR),
          Math.abs(g - bgG),
          Math.abs(b - bgB),
        );
        if (a > 0 && diffFromBg >= 8) {
          nonEmptyCount++;
        }
      }
    }

    const n = luminances.length || 1;
    const mean = luminances.reduce((acc, v) => acc + v, 0) / n;
    const variance =
      luminances.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / n;

    return {
      width: w,
      height: h,
      gridSize: grid,
      rgba,
      distinctQuantizedColors: colors.size,
      luminanceVariance: variance,
      nonEmptyPixelFraction: nonEmptyCount / n,
    };
  }, gridSize);

  expect(fp, 'Failed to capture iso-canvas 2D pixel fingerprint').not.toBeNull();
  return fp!;
}

export async function assertCanvasNonBlank(
  page: Page,
  opts: { minDistinctColors?: number; minVariance?: number } = {},
): Promise<CanvasFingerprint> {
  const minDistinctColors = opts.minDistinctColors ?? 4;
  const minVariance = opts.minVariance ?? 15;
  const fp = await captureCanvasFingerprint(page);

  expect(fp.width, 'iso-canvas backing width must be > 0').toBeGreaterThan(0);
  expect(fp.height, 'iso-canvas backing height must be > 0').toBeGreaterThan(0);
  expect(
    fp.distinctQuantizedColors,
    `iso-canvas looks blank/flat (${fp.distinctQuantizedColors} distinct colors < ${minDistinctColors})`,
  ).toBeGreaterThanOrEqual(minDistinctColors);
  expect(
    fp.luminanceVariance,
    `iso-canvas luminance variance too low (${fp.luminanceVariance.toFixed(2)} < ${minVariance})`,
  ).toBeGreaterThanOrEqual(minVariance);
  expect(
    fp.nonEmptyPixelFraction,
    'iso-canvas must render visible non-background content',
  ).toBeGreaterThan(0.02);

  return fp;
}

export function diffCanvasFingerprints(
  before: CanvasFingerprint,
  after: CanvasFingerprint,
  channelDelta = 12,
): CanvasDiffResult {
  const sampleCount = Math.min(
    Math.floor(before.rgba.length / 4),
    Math.floor(after.rgba.length / 4),
  );
  let changedCount = 0;
  let totalAbsDiff = 0;

  for (let i = 0; i < sampleCount; i++) {
    const baseIdx = i * 4;
    const dr = Math.abs((before.rgba[baseIdx] ?? 0) - (after.rgba[baseIdx] ?? 0));
    const dg = Math.abs(
      (before.rgba[baseIdx + 1] ?? 0) - (after.rgba[baseIdx + 1] ?? 0),
    );
    const db = Math.abs(
      (before.rgba[baseIdx + 2] ?? 0) - (after.rgba[baseIdx + 2] ?? 0),
    );
    const maxDelta = Math.max(dr, dg, db);
    totalAbsDiff += (dr + dg + db) / 3;
    if (maxDelta >= channelDelta) {
      changedCount++;
    }
  }

  return {
    changedCount,
    totalSamples: sampleCount,
    changedFraction: sampleCount > 0 ? changedCount / sampleCount : 0,
    meanAbsDiff: sampleCount > 0 ? totalAbsDiff / sampleCount : 0,
  };
}

export function assertCanvasVisuallyChanged(
  before: CanvasFingerprint,
  after: CanvasFingerprint,
  minChangedFraction = 0.01,
  label = 'canvas update',
): CanvasDiffResult {
  const diff = diffCanvasFingerprints(before, after);
  expect(
    diff.changedFraction,
    `Expected visible canvas change for "${label}" (changed ${(diff.changedFraction * 100).toFixed(2)}% < ${(minChangedFraction * 100).toFixed(2)}%, meanAbsDiff=${diff.meanAbsDiff.toFixed(2)})`,
  ).toBeGreaterThanOrEqual(minChangedFraction);
  return diff;
}

export async function waitForCanvasMotion(
  page: Page,
  opts: {
    timeoutMs?: number;
    minChangedFraction?: number;
    label?: string;
  } = {},
): Promise<CanvasDiffResult> {
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const minChangedFraction = opts.minChangedFraction ?? 0.001;
  const label = opts.label ?? 'canvas motion';
  const baseline = await captureCanvasFingerprint(page);
  let latestDiff: CanvasDiffResult = {
    changedCount: 0,
    totalSamples: Math.floor(baseline.rgba.length / 4),
    changedFraction: 0,
    meanAbsDiff: 0,
  };

  await expect
    .poll(
      async () => {
        const current = await captureCanvasFingerprint(page);
        latestDiff = diffCanvasFingerprints(baseline, current);
        return latestDiff.changedFraction;
      },
      {
        timeout: timeoutMs,
        intervals: [250, 400, 600],
        message: `Waiting for visible ${label} (changedFraction >= ${(minChangedFraction * 100).toFixed(2)}%)`,
      },
    )
    .toBeGreaterThanOrEqual(minChangedFraction);

  return latestDiff;
}

// ---------------------------------------------------------------------------
// Cross-Browser Mobile Touch & Pointer Gesture Helpers
// (Avoids Touch/TouchEvent constructors — WebKit 27.2 safe!)
// ---------------------------------------------------------------------------

export async function getUnobstructedCanvasPoint(
  page: Page,
  relX = 0.5,
  relY = 0.45,
): Promise<{ x: number; y: number }> {
  await expect(page.getByTestId('iso-canvas')).toBeVisible();

  const pt = await page.evaluate(
    ({ rx, ry }) => {
      const canvas = document.querySelector(
        '[data-testid="iso-canvas"]',
      ) as HTMLCanvasElement | null;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const targetX = rect.left + rect.width * rx;
      const targetY = rect.top + rect.height * ry;

      const isCanvasAt = (x: number, y: number): boolean => {
        if (
          x < rect.left + 4 ||
          x > rect.right - 4 ||
          y < rect.top + 4 ||
          y > rect.bottom - 4
        ) {
          return false;
        }
        return document.elementFromPoint(x, y) === canvas;
      };

      if (isCanvasAt(targetX, targetY)) {
        return { x: targetX, y: targetY };
      }

      // Expanding spiral search so HUD overlays never intercept taps in 343px Landscape
      for (let radius = 16; radius <= Math.max(rect.width, rect.height) * 0.6; radius += 16) {
        for (let angleDeg = 0; angleDeg < 360; angleDeg += 30) {
          const rad = (angleDeg * Math.PI) / 180;
          const cx = targetX + Math.cos(rad) * radius;
          const cy = targetY + Math.sin(rad) * radius;
          if (isCanvasAt(cx, cy)) {
            return { x: cx, y: cy };
          }
        }
      }

      return null;
    },
    { rx: relX, ry: relY },
  );

  expect(
    pt,
    `Could not locate an unobstructed canvas point near (${relX}, ${relY})`,
  ).not.toBeNull();
  return pt!;
}

export async function tapCanvas(
  page: Page,
  relX = 0.5,
  relY = 0.45,
): Promise<{ x: number; y: number }> {
  const pt = await getUnobstructedCanvasPoint(page, relX, relY);
  await page.touchscreen.tap(pt.x, pt.y);
  await waitAnimationFrames(page, 2);
  return pt;
}

export async function panCanvas(
  page: Page,
  fromRel: { x: number; y: number } = { x: 0.65, y: 0.45 },
  toRel: { x: number; y: number } = { x: 0.35, y: 0.45 },
  steps = 10,
): Promise<void> {
  const start = await getUnobstructedCanvasPoint(page, fromRel.x, fromRel.y);
  const end = await getUnobstructedCanvasPoint(page, toRel.x, toRel.y);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps });
  await page.mouse.up();
  await waitAnimationFrames(page, 2);
}

export async function pinchCanvas(
  page: Page,
  direction: 'in' | 'out',
  browserName: string,
  steps = 8,
): Promise<void> {
  const canvas = page.getByTestId('iso-canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box, 'iso-canvas bounding box required for pinch').not.toBeNull();
  const center = await getUnobstructedCanvasPoint(page, 0.5, 0.45);

  const maxHalfSpan = Math.min(box!.width, box!.height) * 0.35;
  const near = Math.max(12, Math.min(28, maxHalfSpan * 0.35));
  let far = Math.max(near + 20, Math.min(110, maxHalfSpan));

  // Clamp far so both horizontal touch endpoints resolve to iso-canvas (never HUD overlays)
  const safeFar = await page.evaluate(
    ({ cx, cy, minD, maxD }) => {
      const el = document.querySelector(
        '[data-testid="iso-canvas"]',
      ) as HTMLCanvasElement | null;
      if (!el) return maxD;
      const rect = el.getBoundingClientRect();
      const isCanvas = (x: number, y: number): boolean =>
        x >= rect.left + 2 &&
        x <= rect.right - 2 &&
        y >= rect.top + 2 &&
        y <= rect.bottom - 2 &&
        document.elementFromPoint(x, y) === el;

      for (let d = Math.floor(maxD); d >= Math.ceil(minD); d -= 4) {
        if (isCanvas(cx - d, cy) && isCanvas(cx + d, cy)) {
          return d;
        }
      }
      return minD;
    },
    { cx: center.x, cy: center.y, minD: near + 8, maxD: far },
  );
  far = Math.max(near + 8, Math.min(far, safeFar));

  const dStart = direction === 'out' ? near : far;
  const dEnd = direction === 'out' ? far : near;

  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { x: Math.round(center.x - dStart), y: Math.round(center.y), id: 1 },
          { x: Math.round(center.x + dStart), y: Math.round(center.y), id: 2 },
        ],
      });
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const dist = dStart + (dEnd - dStart) * t;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            { x: Math.round(center.x - dist), y: Math.round(center.y), id: 1 },
            { x: Math.round(center.x + dist), y: Math.round(center.y), id: 2 },
          ],
        });
        await waitAnimationFrames(page, 1);
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    } finally {
      await cdp.detach();
    }
  } else {
    // WebKit 27.2 safe dual-PointerEvent pinch (avoids Touch constructor)
    await page.evaluate(
      async ({ cx, cy, startDist, endDist, totalSteps }) => {
        const el = document.querySelector(
          '[data-testid="iso-canvas"]',
        ) as HTMLCanvasElement | null;
        if (!el) return;

        const fire = (
          type: string,
          id: number,
          x: number,
          y: number,
          isPrimary: boolean,
          buttons: number,
        ): void => {
          el.dispatchEvent(
            new PointerEvent(type, {
              pointerId: id,
              pointerType: 'touch',
              clientX: x,
              clientY: y,
              isPrimary,
              buttons,
              bubbles: true,
              cancelable: true,
            }),
          );
        };

        const nextFrame = (): Promise<void> =>
          new Promise((r) => requestAnimationFrame(() => r()));

        fire('pointerdown', 201, cx - startDist, cy, true, 1);
        fire('pointerdown', 202, cx + startDist, cy, false, 1);
        await nextFrame();

        for (let i = 1; i <= totalSteps; i++) {
          const t = i / totalSteps;
          const dist = startDist + (endDist - startDist) * t;
          fire('pointermove', 201, cx - dist, cy, true, 1);
          fire('pointermove', 202, cx + dist, cy, false, 1);
          await nextFrame();
        }

        fire('pointerup', 202, cx + endDist, cy, false, 0);
        fire('pointerup', 201, cx - endDist, cy, true, 0);
      },
      {
        cx: center.x,
        cy: center.y,
        startDist: dStart,
        endDist: dEnd,
        totalSteps: steps,
      },
    );
  }

  await waitAnimationFrames(page, 2);
}

// ---------------------------------------------------------------------------
// PWA Manifest, Icons & Workbox Service Worker Offline Verification
// ---------------------------------------------------------------------------

export async function verifyPwaManifestIconsAndOffline(
  page: Page,
  context: BrowserContext,
): Promise<void> {
  // 1. Manifest link & schema validation
  const manifestHref = await page
    .locator('link[rel="manifest"]')
    .getAttribute('href');
  expect(manifestHref, 'HTML must include <link rel="manifest">').toBeTruthy();

  const manifestUrl = new URL(manifestHref!, page.url()).toString();
  const manifestRes = await page.request.get(manifestUrl);
  expect(manifestRes.status(), 'manifest.webmanifest must return HTTP 200').toBe(
    200,
  );
  const manifest = (await manifestRes.json()) as {
    name?: string;
    short_name?: string;
    display?: string;
    start_url?: string;
    icons?: Array<{ src: string; sizes?: string; type?: string; purpose?: string }>;
  };

  expect(manifest.name).toBe('Pocket Coaster Tycoon');
  expect(manifest.display).toBe('standalone');
  const icons = manifest.icons ?? [];
  expect(
    Array.isArray(manifest.icons) && icons.length >= 3,
    'PWA manifest must declare at least 3 icons',
  ).toBe(true);
  expect(
    icons.some((icon) => (icon.sizes ?? '').includes('192x192')),
    'PWA manifest must declare a 192x192 icon (PLAT-02)',
  ).toBe(true);
  expect(
    icons.some((icon) => (icon.sizes ?? '').includes('512x512')),
    'PWA manifest must declare a 512x512 icon (PLAT-02)',
  ).toBe(true);
  expect(
    icons.some((icon) => (icon.purpose ?? '').toLowerCase().includes('maskable')),
    'PWA manifest must declare a maskable icon (PLAT-02)',
  ).toBe(true);

  // 2. Icons HTTP 200 + raster PNG naturalWidth > 0 (manifest icons + apple-touch-icon)
  const appleIconHref = await page
    .locator('link[rel="apple-touch-icon"]')
    .getAttribute('href');
  expect(
    appleIconHref,
    'HTML must include <link rel="apple-touch-icon">',
  ).toBeTruthy();

  const iconSrcs = Array.from(
    new Set([appleIconHref!, ...(manifest.icons ?? []).map((icon) => icon.src)]),
  );

  for (const src of iconSrcs) {
    const absUrl = new URL(src, page.url()).toString();
    const res = await page.request.get(absUrl);
    expect(res.status(), `PWA icon ${src} must return HTTP 200`).toBe(200);
  }

  const pngSrcs = iconSrcs.filter((s) => s.toLowerCase().endsWith('.png'));
  expect(pngSrcs.length, 'At least one raster PNG icon must exist').toBeGreaterThan(
    0,
  );

  const loadedDims = await page.evaluate(async (urls: string[]) => {
    const results: Array<{ url: string; width: number; height: number }> = [];
    for (const url of urls) {
      const dims = await new Promise<{ width: number; height: number }>(
        (resolve) => {
          const img = new Image();
          img.onload = () =>
            resolve({ width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => resolve({ width: 0, height: 0 });
          img.src = url;
        },
      );
      results.push({ url, ...dims });
    }
    return results;
  }, pngSrcs);

  for (const item of loadedDims) {
    expect(
      item.width,
      `PNG icon ${item.url} must decode with naturalWidth > 0`,
    ).toBeGreaterThan(0);
    expect(
      item.height,
      `PNG icon ${item.url} must decode with naturalHeight > 0`,
    ).toBeGreaterThan(0);
  }

  // 3. Service Worker activation, Workbox precache & active controller
  await ensureServiceWorkerControlled(page);

  // 4. Offline reload verification (always restore online state in finally)
  try {
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 });
    await expect(page.getByTestId('app-shell')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
}

export async function ensureServiceWorkerControlled(page: Page): Promise<void> {
  const swStatus = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      return {
        supported: false,
        activeState: null as string | null,
        controlled: false,
        caches: [] as string[],
      };
    }
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
    ]);
    const cacheNames = 'caches' in window ? await caches.keys() : [];
    return {
      supported: true,
      activeState: reg?.active?.state ?? null,
      controlled: Boolean(navigator.serviceWorker.controller),
      caches: cacheNames,
    };
  });

  expect(swStatus.supported, 'Service Worker API must be available').toBe(true);
  expect(
    swStatus.activeState,
    'Workbox Service Worker must reach activated state',
  ).toBe('activated');
  expect(
    swStatus.caches.some((name) => name.includes('workbox-precache')),
    `Expected workbox-precache cache in [${swStatus.caches.join(', ')}]`,
  ).toBe(true);

  if (!swStatus.controlled) {
    await page.reload({ waitUntil: 'networkidle' });
  }

  await expect
    .poll(
      async () =>
        page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
      {
        timeout: 8_000,
        intervals: [200, 400, 600],
        message: 'Waiting for Workbox Service Worker to control the page before offline transition',
      },
    )
    .toBe(true);
}

export async function isToggleActive(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    if (
      el instanceof HTMLInputElement &&
      (el.type === 'checkbox' || el.type === 'radio')
    ) {
      return el.checked;
    }
    const nestedInput = el.querySelector(
      'input[type="checkbox"], input[type="radio"]',
    ) as HTMLInputElement | null;
    if (nestedInput) {
      return nestedInput.checked;
    }
    return (
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('aria-checked') === 'true' ||
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-current') === 'true' ||
      el.getAttribute('data-active') === 'true' ||
      el.getAttribute('data-state') === 'checked' ||
      el.getAttribute('data-state') === 'on' ||
      el.getAttribute('data-state') === 'active'
    );
  });
}

export async function flushAutosave(
  page: Page,
  expectedSubstring?: string,
): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('visibilitychange'));
  });

  const startMs = Date.now();
  const settleWindowMs = 1_200;
  let previousSerialized: string | null = null;

  await expect
    .poll(
      async () => {
        const state = await page.evaluate(async () => {
          const keys = Object.keys(window.localStorage).sort();
          const serialized = JSON.stringify(
            keys.map((k) => [k, window.localStorage.getItem(k)]),
          );
          let hasIdb = false;
          if (
            'indexedDB' in window &&
            typeof indexedDB.databases === 'function'
          ) {
            const dbs = await indexedDB.databases().catch(() => []);
            hasIdb = dbs.length > 0;
          }
          return {
            hasLocalStorage: keys.length > 0,
            hasIdb,
            serialized,
          };
        });

        const hasStorage = state.hasLocalStorage || state.hasIdb;
        if (!hasStorage) {
          previousSerialized = state.serialized;
          return false;
        }

        if (expectedSubstring && state.serialized.includes(expectedSubstring)) {
          return true;
        }

        const isStable =
          previousSerialized !== null && state.serialized === previousSerialized;
        previousSerialized = state.serialized;
        return isStable && Date.now() - startMs >= settleWindowMs;
      },
      {
        timeout: 5_000,
        intervals: [200, 300, 400],
        message:
          'Waiting for local autosave to flush changes to localStorage or IndexedDB',
      },
    )
    .toBe(true);
  await waitAnimationFrames(page, 2);
}

// ---------------------------------------------------------------------------
// UI-Only Opaque-Box Coaster Builder, Inspector, Modes & Finance Helpers
// Strictly uses canonical `data-testid`s from PROJECT.md § Interface Contracts #3
// ---------------------------------------------------------------------------

export async function openCoasterPicker(page: Page): Promise<void> {
  const modal = page.getByTestId('coaster-picker-modal');
  if (!(await modal.isVisible())) {
    await page.getByTestId('dock-new-coaster-btn').click();
    await expect(modal).toBeVisible();
  }
}

export async function createNewCoaster(
  page: Page,
  typeId: CoasterTypeId,
): Promise<void> {
  await openCoasterPicker(page);
  await page.getByTestId(`select-coaster-${typeId}`).click();
  await expect(page.getByTestId('coaster-picker-modal')).toBeHidden();
}

export function getStarterBlueprints(page: Page): Locator {
  return page.locator('[data-testid^="load-blueprint-"]');
}

export async function findStarterBlueprintByPattern(
  page: Page,
  pattern: RegExp,
): Promise<Locator> {
  const blueprints = getStarterBlueprints(page);
  const entries = await blueprints.evaluateAll((els) =>
    els.map((el) => ({
      testId: el.getAttribute('data-testid') ?? '',
      text: (
        (el instanceof HTMLElement ? el.innerText : el.textContent) ??
        el.textContent ??
        ''
      ).trim(),
    })),
  );
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (pattern.test(entry.testId) || pattern.test(entry.text)) {
      return blueprints.nth(i);
    }
  }
  return blueprints.filter({ hasText: pattern }).first();
}

export async function loadStarterBlueprintByPattern(
  page: Page,
  pattern: RegExp,
): Promise<void> {
  await openCoasterPicker(page);
  const matching = await findStarterBlueprintByPattern(page, pattern);
  await expect(
    matching,
    `Starter blueprint matching ${pattern.toString()} must be visible in coaster-picker-modal`,
  ).toBeVisible();
  await matching.click();
  await expect(page.getByTestId('coaster-picker-modal')).toBeHidden();
  await waitAnimationFrames(page, 2);
}

export async function selectCategory(
  page: Page,
  cat: PieceCategory,
): Promise<void> {
  const tab = page.getByTestId(`cat-${cat}`);
  await expect(tab).toBeVisible();
  await tab.click();
}

const ALL_PIECE_CATEGORIES: readonly PieceCategory[] = [
  'basic',
  'slopes',
  'turns',
  'bank',
  'special',
] as const;

export async function selectPiece(
  page: Page,
  pieceType: string,
  category?: PieceCategory,
): Promise<void> {
  if (category) {
    await selectCategory(page, category);
  }
  const btn = page.getByTestId(`piece-${pieceType}`);
  if (!(await btn.isVisible().catch(() => false))) {
    for (const fallbackCat of ALL_PIECE_CATEGORIES) {
      if (fallbackCat === category) continue;
      const tab = page.getByTestId(`cat-${fallbackCat}`);
      if (await tab.isVisible().catch(() => false)) {
        await tab.click();
        if (await btn.isVisible().catch(() => false)) {
          break;
        }
      }
    }
  }
  await expect(btn).toBeVisible();
  await btn.click();
}

export async function setChainLift(page: Page, enabled: boolean): Promise<void> {
  const toggle = page.getByTestId('dock-chain-toggle');
  await expect(toggle).toBeVisible();
  const isPressed = await isToggleActive(toggle);
  if (isPressed !== enabled) {
    await toggle.click();
  }
}

export async function placePiece(page: Page): Promise<void> {
  const placeBtn = page.getByTestId('dock-place-btn');
  await expect(placeBtn).toBeVisible();
  await expect(placeBtn).toBeEnabled();
  await placeBtn.click();
  await waitAnimationFrames(page, 1);
}

export async function placeInitialStation(
  page: Page,
  tiles = 3,
  relX = 0.5,
  relY = 0.45,
): Promise<void> {
  await selectCategory(page, 'basic');
  const stationBtn = page.getByTestId('piece-station');
  if ((await stationBtn.isVisible()) && (await stationBtn.isEnabled())) {
    await stationBtn.click();
  }

  const placeBtn = page.getByTestId('dock-place-btn');
  const undoBtn = page.getByTestId('dock-undo-btn');

  // If the new coaster needs an initial canvas terrain tap before placement is enabled, tap terrain first.
  const undoWasDisabled = await undoBtn.isDisabled().catch(() => true);
  if (undoWasDisabled) {
    await tapCanvas(page, relX, relY);
  }

  // Place requested station tiles via Build CTA (if terrain tap already placed 1 tile, placing tiles-1 or tiles
  // guarantees >= 3 contiguous station tiles as required by RCT TRACK-08).
  const undoEnabledAfterTap = await undoBtn.isEnabled().catch(() => false);
  const remainingTiles = undoEnabledAfterTap ? Math.max(0, tiles - 1) : tiles;

  for (let i = 0; i < remainingTiles; i++) {
    if ((await stationBtn.isVisible()) && (await stationBtn.isEnabled())) {
      await stationBtn.click();
    }
    await expect(placeBtn).toBeEnabled();
    await placeBtn.click();
    await waitAnimationFrames(page, 1);
  }
}

export async function buildTrackSequence(
  page: Page,
  steps: readonly TrackBuildStep[],
): Promise<void> {
  for (const step of steps) {
    await selectPiece(page, step.piece, step.cat);
    if (typeof step.chain === 'boolean') {
      await setChainLift(page, step.chain);
    }
    const repeat = step.count ?? 1;
    for (let i = 0; i < repeat; i++) {
      await placePiece(page);
    }
  }
}

export async function autoCompleteCircuit(page: Page): Promise<void> {
  const autoBtn = page.getByTestId('dock-autocomplete-btn');
  await expect(autoBtn).toBeVisible();
  await expect(autoBtn).toBeEnabled();
  await autoBtn.click();
  await waitAnimationFrames(page, 2);

  // UX-04 supports 1-tap preview & commit (or instant commit). If auto-complete remains enabled
  // in preview state, tap again to commit the previewed closing path.
  if (await autoBtn.isEnabled().catch(() => false)) {
    const label = (await autoBtn.innerText().catch(() => '')).toLowerCase();
    if (label.includes('confirm') || label.includes('apply') || label.includes('commit')) {
      await autoBtn.click();
      await waitAnimationFrames(page, 2);
    } else {
      const placeBtn = page.getByTestId('dock-place-btn');
      if (await placeBtn.isEnabled().catch(() => false)) {
        const placeLabel = (await placeBtn.innerText().catch(() => '')).toLowerCase();
        if (placeLabel.includes('complete') || placeLabel.includes('confirm') || placeLabel.includes('apply')) {
          await placeBtn.click();
          await waitAnimationFrames(page, 2);
        }
      }
    }
  }
}

export async function undoPiece(page: Page, times = 1): Promise<void> {
  const undoBtn = page.getByTestId('dock-undo-btn');
  for (let i = 0; i < times; i++) {
    await expect(undoBtn).toBeEnabled();
    await undoBtn.click();
    await waitAnimationFrames(page, 1);
  }
}

export async function demolishCoaster(page: Page): Promise<void> {
  const demolishBtn = page.getByTestId('dock-demolish-btn');
  await expect(demolishBtn).toBeVisible();
  await expect(demolishBtn).toBeEnabled();
  await demolishBtn.click();

  // Handle optional confirmation button inside a dialog if M5 prompts before full demolish
  const confirmBtn = page
    .getByRole('button', { name: /confirm|demolish|delete|yes/i })
    .filter({ hasNotText: /cancel/i });
  if ((await confirmBtn.count()) > 1) {
    const dialogConfirm = page
      .getByRole('dialog')
      .getByRole('button', { name: /confirm|demolish|delete|yes/i })
      .first();
    if (await dialogConfirm.isVisible().catch(() => false)) {
      await dialogConfirm.click();
    }
  }
  await waitAnimationFrames(page, 2);
}

export async function openInspector(page: Page): Promise<void> {
  const drawer = page.getByTestId('inspector-drawer');
  if (!(await drawer.isVisible())) {
    await page.getByTestId('dock-inspector-btn').click();
    await expect(drawer).toBeVisible();
  }
}

export async function closeModalOrDrawer(
  page: Page,
  containerTestId?: string,
): Promise<void> {
  if (containerTestId) {
    const container = page.getByTestId(containerTestId);
    if (!(await container.isVisible())) return;

    const closeBtn = container
      .getByRole('button', { name: /close|done|dismiss|cancel|×|✕/i })
      .first();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
      await container.waitFor({ state: 'hidden', timeout: 800 }).catch(() => {});
      if (!(await container.isVisible().catch(() => false))) return;
    }

    await page.keyboard.press('Escape');
    await container.waitFor({ state: 'hidden', timeout: 800 }).catch(() => {});
    if (!(await container.isVisible().catch(() => false))) return;

    if (containerTestId === 'inspector-drawer') {
      await page.getByTestId('dock-inspector-btn').click();
    }
    await expect(container).toBeHidden();
    return;
  }

  await page.keyboard.press('Escape');
}

export async function setRideStatus(
  page: Page,
  status: RideStatus,
): Promise<void> {
  await openInspector(page);
  const statusBtn = page.getByTestId(`status-${status}`);
  await expect(statusBtn).toBeVisible();
  await expect(statusBtn).toBeEnabled();
  await statusBtn.click();
  await waitAnimationFrames(page, 1);
}

export async function setSimSpeed(page: Page, speed: SimSpeed): Promise<void> {
  const btn = page.getByTestId(`hud-speed-${speed}`);
  await expect(btn).toBeVisible();
  await btn.click();
}

export async function parseNumericText(locator: Locator): Promise<number> {
  const raw = (await locator.innerText()).trim();
  const normalized = raw.replace(/[−–]/g, '-');
  const match = normalized.match(/(-)?\s*\$?\s*(-)?(\d[\d,]*(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Could not parse numeric value from text: "${raw}"`);
  }
  const isNeg = Boolean(match[1] || match[2]);
  const value = Number(match[3]!.replace(/,/g, ''));
  return isNeg && value !== 0 ? -value : value;
}

export async function readRatings(
  page: Page,
  ensureOpen = true,
): Promise<RideRatingsReading> {
  if (ensureOpen) {
    await openInspector(page);
  }
  const eLoc = page.getByTestId('rating-excitement');
  const iLoc = page.getByTestId('rating-intensity');
  const nLoc = page.getByTestId('rating-nausea');

  const [rawE, rawI, rawN] = await Promise.all([
    eLoc.innerText(),
    iLoc.innerText(),
    nLoc.innerText(),
  ]);
  const excitementText = rawE.trim();
  const intensityText = rawI.trim();
  const nauseaText = rawN.trim();

  const tryParse = (text: string): number => {
    const normalized = text.replace(/[−–]/g, '-');
    const match = normalized.match(/(-)?\s*\$?\s*(-)?(\d[\d,]*(?:\.\d+)?)/);
    if (!match) return Number.NaN;
    const isNeg = Boolean(match[1] || match[2]);
    const value = Number(match[3]!.replace(/,/g, ''));
    return isNeg && value !== 0 ? -value : value;
  };

  return {
    excitement: tryParse(excitementText),
    intensity: tryParse(intensityText),
    nausea: tryParse(nauseaText),
    excitementText,
    intensityText,
    nauseaText,
  };
}

export async function waitForValidRatings(
  page: Page,
  timeoutMs = 25_000,
): Promise<RideRatingsReading> {
  await openInspector(page);
  let latest: RideRatingsReading = {
    excitement: Number.NaN,
    intensity: Number.NaN,
    nausea: Number.NaN,
    excitementText: '',
    intensityText: '',
    nauseaText: '',
  };

  await expect
    .poll(
      async () => {
        latest = await readRatings(page, false);
        return (
          Number.isFinite(latest.excitement) &&
          latest.excitement > 0 &&
          Number.isFinite(latest.intensity) &&
          latest.intensity > 0 &&
          Number.isFinite(latest.nausea) &&
          latest.nausea > 0 &&
          VERBAL_RATING_BAND_RE.test(latest.excitementText) &&
          VERBAL_RATING_BAND_RE.test(latest.intensityText) &&
          VERBAL_RATING_BAND_RE.test(latest.nauseaText)
        );
      },
      {
        timeout: timeoutMs,
        intervals: [400, 600, 800],
        message: 'Waiting for completed test lap to populate numeric E/I/N ratings and OpenRCT2 verbal bands',
      },
    )
    .toBe(true);

  return latest;
}

export async function readTelemetry(page: Page): Promise<RideTelemetryReading> {
  await openInspector(page);
  const speed = await parseNumericText(page.getByTestId('inspector-speed'));
  const vertG = await parseNumericText(page.getByTestId('inspector-vert-g'));
  const latG = await parseNumericText(page.getByTestId('inspector-lat-g'));
  return { speed, vertG, latG };
}

export async function readTicketPrice(page: Page): Promise<number> {
  await openInspector(page);
  return parseNumericText(page.getByTestId('ticket-price-value'));
}

export async function stepTicketPrice(
  page: Page,
  deltaSteps: number,
): Promise<number> {
  await openInspector(page);
  const btn = page.getByTestId(
    deltaSteps >= 0 ? 'ticket-price-inc' : 'ticket-price-dec',
  );
  await expect(btn).toBeVisible();
  await btn.scrollIntoViewIfNeeded();
  const steps = Math.abs(deltaSteps);
  for (let i = 0; i < steps; i++) {
    if (await btn.isDisabled()) break;
    const box = await btn.boundingBox();
    if (!box) break;
    await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.5);
  }
  await waitAnimationFrames(page, 1);
  return readTicketPrice(page);
}

export async function readRideValue(page: Page): Promise<number> {
  await openInspector(page);
  return parseNumericText(page.getByTestId('ride-value'));
}

export async function readProfitHr(page: Page): Promise<number> {
  await openInspector(page);
  return parseNumericText(page.getByTestId('ride-profit-hr'));
}

export async function readThroughput(page: Page): Promise<number> {
  await openInspector(page);
  return parseNumericText(page.getByTestId('ride-throughput'));
}

export async function openChallengeHub(page: Page): Promise<void> {
  const modal = page.getByTestId('challenge-hub-modal');
  if (!(await modal.isVisible())) {
    await page.getByTestId('hud-mode-btn').click();
    await expect(modal).toBeVisible();
  }
}

export async function enterSandboxMode(page: Page): Promise<void> {
  await openChallengeHub(page);
  await page.getByTestId('mode-sandbox-btn').click();
  await expect(page.getByTestId('challenge-hub-modal')).toBeHidden();
}

export async function startChallenge(
  page: Page,
  id: ChallengeId,
): Promise<void> {
  await openChallengeHub(page);
  const card = page.getByTestId(`challenge-card-${id}`);
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('challenge-hub-modal')).toBeHidden();
  await expect(page.getByTestId('challenge-status-banner')).toBeVisible();
}

export async function openFinanceModal(page: Page): Promise<void> {
  const modal = page.getByTestId('finance-modal');
  if (!(await modal.isVisible())) {
    await page.getByTestId('hud-finance-btn').click();
    await expect(modal).toBeVisible();
  }
}

export async function readLoanBalance(page: Page): Promise<number> {
  await openFinanceModal(page);
  return parseNumericText(page.getByTestId('loan-value'));
}

export async function borrowLoan(page: Page, steps = 1): Promise<number> {
  await openFinanceModal(page);
  const btn = page.getByTestId('loan-borrow-btn');
  for (let i = 0; i < steps; i++) {
    if (await btn.isDisabled()) break;
    await btn.click();
  }
  return readLoanBalance(page);
}

export async function repayLoan(page: Page, steps = 1): Promise<number> {
  await openFinanceModal(page);
  const btn = page.getByTestId('loan-repay-btn');
  for (let i = 0; i < steps; i++) {
    if (await btn.isDisabled()) break;
    await btn.click();
  }
  return readLoanBalance(page);
}

export async function readHudCash(page: Page): Promise<number> {
  return parseNumericText(page.getByTestId('hud-cash'));
}

export async function readHudProfitHr(page: Page): Promise<number> {
  return parseNumericText(page.getByTestId('hud-profit-hr'));
}

export async function readHudGuests(page: Page): Promise<number> {
  return parseNumericText(page.getByTestId('hud-guests'));
}

export async function readHudDate(page: Page): Promise<string> {
  return (await page.getByTestId('hud-date').innerText()).trim();
}
