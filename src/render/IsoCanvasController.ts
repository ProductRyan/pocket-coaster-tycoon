import type {
  CameraState,
  GhostPreview,
  ParkTerrain,
  PlacedTrackPiece,
  RenderSnapshot,
} from '@engine/types';
import {
  PAN_BOUNDS_MARGIN,
  ZOOM_STEP_FACTOR,
  centerCameraOn,
  computeEffectiveDpr,
  createCamera,
  panCamera,
  rotateCameraCCW,
  rotateCameraCW,
  updateFollowTrainCamera,
  zoomCameraAt,
} from './camera';
import { sortRenderItemsInPlace } from './depthSort';
import { renderOverlays } from './overlayRenderer';
import {
  pickTrackPiece,
  screenToTerrainTile,
  worldToScreen,
} from './projection';
import type { ViewportSize } from './projection';
import { TerrainCache } from './terrainRenderer';
import { collectTrackDrawItems } from './trackRenderer';
import type { RenderDrawItem, TrackClearanceMap } from './trackRenderer';
import { collectTrainDrawItems } from './trainRenderer';
import type { TrainStatusBadge } from './trainRenderer';

// ============================================================================
// PUBLIC CONTROLLER CONTRACT (PROJECT.md § Interface Contracts #2)
// ============================================================================

export interface IsoCanvasControllerOptions {
  canvas: HTMLCanvasElement;
  getSnapshot: () => RenderSnapshot;
  onTileTap: (x: number, y: number, z: number) => void;
  onTrackTap: (coasterId: string, pieceIndex: number) => void;
  onCameraChange?: (cameraState: CameraState) => void;
  initialCamera?: Partial<CameraState>;
  units?: 'imperial' | 'metric';
}

interface TrackedPointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTimeMs: number;
  maxTravelPx: number;
  pointerType: string;
  button: number;
}

type GestureMode = 'idle' | 'tap_pending' | 'pan' | 'pinch';

const TAP_MAX_TRAVEL_PX = 8;
const TAP_MAX_DURATION_MS = 300;
const TRACK_TAP_HIT_RADIUS_PX = 18;
const CAMERA_EMIT_THROTTLE_MS = 100;
const IDLE_AMBIENT_INTERVAL_MS = 220; // ~4.5 Hz for idle cursor bob / alert pulse
const SKY_BG_COLOR = '#12263a';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hashString(h: number, str: string): number {
  let out = h >>> 0;
  for (let i = 0; i < str.length; i++) {
    out = Math.imul(out ^ str.charCodeAt(i), 16777619) >>> 0;
  }
  return out;
}

function hashNum(h: number, val: number): number {
  const iv = Number.isFinite(val) ? Math.round(val * 100) : 0;
  return Math.imul(h ^ (iv | 0), 16777619) >>> 0;
}

// ============================================================================
// ISOMETRIC 2.5D CANVAS CONTROLLER (60FPS LOOP + UNIFIED TOUCH/MOUSE GESTURES)
// ============================================================================

export class IsoCanvasController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly getSnapshot: () => RenderSnapshot;
  private readonly onTileTap: (x: number, y: number, z: number) => void;
  private readonly onTrackTap: (coasterId: string, pieceIndex: number) => void;
  private readonly onCameraChange?: (cameraState: CameraState) => void;

  private camera: CameraState;
  private units: 'imperial' | 'metric';
  private viewport: ViewportSize = { width: 393, height: 852 };
  private activeDpr = 1;
  private emaRenderMs = 8;
  private latchedDprCap = 3;
  private fastFrameStreak = 0;
  private slowCadenceStreak = 0;
  private lastRafMs = 0;
  private lastRenderPerfMs = -Infinity;
  private prevActiveRenderPerfMs = -Infinity;
  private lastCameraEmitMs = 0;
  private rafId: number | null = null;
  private destroyed = false;

  // Dirty / scene-change tracking for stationary idle skip & ~8Hz ambient cap
  private dirty = true;
  private hasRenderedOnce = false;
  private lastSimTimeSeconds = -1;
  private lastSceneHash = 0;
  private lastTerrainRef: ParkTerrain | null = null;
  private lastGhostPreviewRef: GhostPreview | null = null;
  private lastSelectedCoasterId: string | null = null;
  private lastSelectedPieceIndex: number | null = null;
  private lastViewportW = 0;
  private lastViewportH = 0;
  private lastRenderedDpr = 0;
  private lastRenderedUnits: 'imperial' | 'metric' = 'imperial';
  private lastCamX = Number.NaN;
  private lastCamY = Number.NaN;
  private lastCamZoom = Number.NaN;
  private lastCamRot = -1;
  private lastCamFollow: string | null = null;
  private lastCamHeightMarks = false;
  private lastCamGForce = false;
  private lastCamGrid = false;

  private readonly terrainCache = new TerrainCache();
  private readonly drawItems: RenderDrawItem[] = [];
  private readonly trainBadges: TrainStatusBadge[] = [];
  private readonly clearanceMap: TrackClearanceMap = new Map();
  private hasClearanceCache = false;
  private readonly lastClearanceKey: Array<{
    id: string;
    len: number;
    lastPiece: PlacedTrackPiece | null;
  }> = [];

  // Unified Pointer & Gesture Arbitrator state
  private readonly activePointers = new Map<number, TrackedPointer>();
  private gestureMode: GestureMode = 'idle';
  private hadMultiTouch = false;
  private lastPinchMidX = 0;
  private lastPinchMidY = 0;
  private lastPinchDist = 0;

  private resizeObserver: ResizeObserver | null = null;

  constructor(options: IsoCanvasControllerOptions) {
    this.canvas = options.canvas;
    this.ctx = this.canvas.getContext('2d');
    this.getSnapshot = options.getSnapshot;
    this.onTileTap = options.onTileTap;
    this.onTrackTap = options.onTrackTap;
    this.onCameraChange = options.onCameraChange;
    this.units = options.units ?? 'imperial';

    this.canvas.style.touchAction = 'none';
    this.measureCanvas();

    const initialSnap = this.getSnapshot();
    const mapSize = initialSnap?.terrain?.mapSize ?? 24;
    const baseCam = createCamera(
      mapSize,
      this.viewport.width,
      this.viewport.height,
    );
    this.camera = {
      ...baseCam,
      ...options.initialCamera,
    };

    this.attachListeners();
    this.emitCameraChange(true);
    this.startLoop();
  }

  // --------------------------------------------------------------------------
  // IMPERATIVE CAMERA & VIEW METHODS (HUD EDGE PILLS UX-02)
  // --------------------------------------------------------------------------

  public rotateCW(): void {
    this.camera = rotateCameraCW(this.camera);
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public rotateCCW(): void {
    this.camera = rotateCameraCCW(this.camera);
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public zoomIn(): void {
    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    this.camera = zoomCameraAt(
      this.camera,
      ZOOM_STEP_FACTOR,
      this.viewport.width * 0.5,
      this.viewport.height * 0.5,
      this.viewport.width,
      this.viewport.height,
      snap.terrain.mapSize,
    );
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public zoomOut(): void {
    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    this.camera = zoomCameraAt(
      this.camera,
      1 / ZOOM_STEP_FACTOR,
      this.viewport.width * 0.5,
      this.viewport.height * 0.5,
      this.viewport.width,
      this.viewport.height,
      snap.terrain.mapSize,
    );
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public centerOn(wx: number, wy: number, wz = 0): void {
    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    this.camera = centerCameraOn(
      { ...this.camera, followCoasterId: null },
      wx,
      wy,
      wz,
      snap.terrain.mapSize,
      this.viewport.width,
      this.viewport.height,
    );
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public ensureWorldPointVisible(wx: number, wy: number, wz = 0): void {
    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
      return;
    }
    const w = this.viewport.width;
    const h = this.viewport.height;
    if (w <= 0 || h <= 0) return;

    const pt = worldToScreen(
      wx,
      wy,
      wz,
      this.camera,
      snap.terrain.mapSize,
      this.viewport,
    );
    const isShortLandscape = h <= 520 && w > h;
    const marginX = isShortLandscape ? 64 : 44;
    const topSafeY = isShortLandscape ? 62 : 108;
    const bottomSafeY = isShortLandscape ? h * 0.72 : h * 0.62;

    if (
      pt.sx < marginX ||
      pt.sx > w - marginX ||
      pt.sy < topSafeY ||
      pt.sy > bottomSafeY
    ) {
      const mapSize = snap.terrain.mapSize;
      const centered = centerCameraOn(
        { ...this.camera, followCoasterId: null },
        wx,
        wy,
        wz,
        mapSize,
        w,
        h,
      );
      this.camera =
        mapSize > 0
          ? {
              ...centered,
              x: clamp(centered.x, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN),
              y: clamp(centered.y, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN),
            }
          : centered;
      this.dirty = true;
      this.emitCameraChange(true);
    }
  }

  public setFollowTrain(coasterId: string | null): void {
    if (this.camera.followCoasterId === coasterId) return;
    this.camera = { ...this.camera, followCoasterId: coasterId };
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public setHeightMarkers(visible: boolean): void {
    if (this.camera.showHeightMarkers === visible) return;
    this.camera = { ...this.camera, showHeightMarkers: visible };
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public setGForceOverlay(visible: boolean): void {
    if (this.camera.showGForceOverlay === visible) return;
    this.camera = { ...this.camera, showGForceOverlay: visible };
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public setShowGrid(visible: boolean): void {
    if (this.camera.showGrid === visible) return;
    this.camera = { ...this.camera, showGrid: visible };
    this.dirty = true;
    this.emitCameraChange(true);
  }

  public setUnits(units: 'imperial' | 'metric'): void {
    if (this.units === units) return;
    this.units = units;
    this.terrainCache.invalidate();
    this.dirty = true;
  }

  public getCameraState(): CameraState {
    return { ...this.camera };
  }

  public invalidateTerrain(): void {
    this.terrainCache.invalidate();
    this.dirty = true;
  }

  // --------------------------------------------------------------------------
  // 60FPS RENDER LOOP & 3-PASS PIPELINE (DIRTY/IDLE THROTTLED)
  // --------------------------------------------------------------------------

  private startLoop(): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    const tick = (nowMs: number): void => {
      if (this.destroyed) return;
      try {
        this.renderFrame(nowMs);
      } finally {
        if (!this.destroyed) {
          this.rafId = requestAnimationFrame(tick);
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private computeTargetDpr(): number {
    const rawDpr =
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const isInteracting =
      this.gestureMode === 'pan' || this.gestureMode === 'pinch';
    const baseDpr = computeEffectiveDpr(rawDpr, isInteracting, this.emaRenderMs);
    return Math.min(baseDpr, this.latchedDprCap);
  }

  private computeSceneFingerprint(snapshot: RenderSnapshot): {
    hash: number;
    hasActiveRide: boolean;
    hasAlertBadge: boolean;
  } {
    let h = 2166136261 >>> 0;
    let hasActiveRide = false;
    let hasAlertBadge = false;

    const coasters = snapshot.coasters;
    h = hashNum(h, coasters.length);

    for (let i = 0; i < coasters.length; i++) {
      const c = coasters[i]!;
      if (
        c.status === 'testing' ||
        c.status === 'open' ||
        c.crashParticles.length > 0
      ) {
        hasActiveRide = true;
      }
      if (c.stalled || c.crashed) {
        hasAlertBadge = true;
      }

      h = hashString(h, c.id);
      h = hashNum(h, c.pieces.length);
      if (c.pieces.length > 0) {
        h = hashString(h, c.pieces[c.pieces.length - 1]!.id);
      }
      h = hashString(h, c.status);
      h = hashNum(h, c.crashed ? 1 : 0);
      h = hashNum(h, c.stalled ? 1 : 0);
      h = hashString(h, c.colors.trackPrimary);
      h = hashString(h, c.colors.trackSpine);
      h = hashString(h, c.colors.support);
      h = hashString(h, c.colors.train);
      h = hashNum(h, c.operatingConfig.useCableLift ? 1 : 0);
      h = hashNum(h, c.operatingConfig.liftSpeedMph);
      h = hashNum(h, c.crashParticles.length);
      h = hashNum(h, c.trains.length);

      for (let tIdx = 0; tIdx < c.trains.length; tIdx++) {
        const t = c.trains[tIdx]!;
        if (t.status === 'flying_off') {
          hasActiveRide = true;
          hasAlertBadge = true;
        } else if (t.status === 'stalled' || t.status === 'crashed') {
          hasAlertBadge = true;
        }
        h = hashString(h, t.status);
        h = hashNum(h, t.headS);
        h = hashNum(h, t.cars.length);
        if (t.cars.length > 0) {
          const lead = t.cars[0]!;
          h = hashNum(h, lead.x);
          h = hashNum(h, lead.y);
          h = hashNum(h, lead.z);
        }
      }
    }

    if (snapshot.buildCursor) {
      const bc = snapshot.buildCursor;
      h = hashNum(h, bc.x);
      h = hashNum(h, bc.y);
      h = hashNum(h, bc.z);
      h = hashNum(h, bc.heading);
      h = hashNum(h, bc.slope);
      h = hashNum(h, bc.bank);
    } else {
      h = hashNum(h, -9999);
    }

    if (snapshot.ghostPreview) {
      h = hashNum(h, snapshot.ghostPreview.pieces.length);
      h = hashNum(h, snapshot.ghostPreview.valid ? 1 : 0);
      h = hashNum(h, snapshot.ghostPreview.collidingTiles.length);
    }

    return { hash: h >>> 0, hasActiveRide, hasAlertBadge };
  }

  public renderFrame(nowMs?: number): void {
    if (this.destroyed || !this.ctx) return;

    const perfNow =
      nowMs ??
      (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dtSec =
      this.lastRafMs > 0
        ? Math.min(0.05, Math.max(0, (perfNow - this.lastRafMs) / 1000))
        : 1 / 60;
    this.lastRafMs = perfNow;
    const wallTimeSec = perfNow / 1000;

    const snapshot = this.getSnapshot();
    if (!snapshot || !snapshot.terrain) {
      return;
    }

    if (this.viewport.width <= 0 || this.viewport.height <= 0) {
      return;
    }

    // Update Follow-Train camera smoothly if active
    let cameraMoved = false;
    if (this.camera.followCoasterId) {
      const nextCam = updateFollowTrainCamera(
        this.camera,
        snapshot,
        dtSec,
        this.viewport.width,
        this.viewport.height,
      );
      if (nextCam.x !== this.camera.x || nextCam.y !== this.camera.y) {
        this.camera = nextCam;
        cameraMoved = true;
        this.emitCameraChange(false, perfNow);
      }
    }

    const targetDpr = this.computeTargetDpr();
    const isInteracting =
      this.gestureMode === 'pan' || this.gestureMode === 'pinch';
    const cam = this.camera;
    const cameraChanged =
      cam.x !== this.lastCamX ||
      cam.y !== this.lastCamY ||
      cam.zoom !== this.lastCamZoom ||
      cam.rotation !== this.lastCamRot ||
      cam.followCoasterId !== this.lastCamFollow ||
      cam.showHeightMarkers !== this.lastCamHeightMarks ||
      cam.showGForceOverlay !== this.lastCamGForce ||
      cam.showGrid !== this.lastCamGrid;

    const viewportOrDprChanged =
      this.viewport.width !== this.lastViewportW ||
      this.viewport.height !== this.lastViewportH ||
      targetDpr !== this.lastRenderedDpr ||
      this.units !== this.lastRenderedUnits;

    const sceneInfo = this.computeSceneFingerprint(snapshot);
    const snapshotChanged =
      snapshot.terrain !== this.lastTerrainRef ||
      snapshot.ghostPreview !== this.lastGhostPreviewRef ||
      snapshot.selectedCoasterId !== this.lastSelectedCoasterId ||
      snapshot.selectedPieceIndex !== this.lastSelectedPieceIndex ||
      sceneInfo.hash !== this.lastSceneHash;

    const activeSimAdvanced =
      sceneInfo.hasActiveRide &&
      snapshot.simTimeSeconds !== this.lastSimTimeSeconds;

    const hasAmbientIdleAnim =
      snapshot.buildCursor !== null ||
      (snapshot.ghostPreview !== null && !snapshot.ghostPreview.valid) ||
      sceneInfo.hasAlertBadge;

    const shouldRender =
      !this.hasRenderedOnce ||
      this.dirty ||
      isInteracting ||
      cameraMoved ||
      cameraChanged ||
      viewportOrDprChanged ||
      snapshotChanged ||
      activeSimAdvanced ||
      (hasAmbientIdleAnim &&
        perfNow - this.lastRenderPerfMs >= IDLE_AMBIENT_INTERVAL_MS);

    if (!shouldRender) {
      this.prevActiveRenderPerfMs = -Infinity;
      this.slowCadenceStreak = 0;
      return;
    }

    const isContinuousActive = activeSimAdvanced || isInteracting || cameraMoved;
    let activeCadenceMs = 0;
    if (isContinuousActive && Number.isFinite(this.prevActiveRenderPerfMs)) {
      const delta = perfNow - this.prevActiveRenderPerfMs;
      if (delta > 0 && delta <= 500) {
        activeCadenceMs = delta;
      }
    }
    this.prevActiveRenderPerfMs = isContinuousActive ? perfNow : -Infinity;
    if (activeCadenceMs > 45) {
      this.slowCadenceStreak++;
    } else {
      this.slowCadenceStreak = 0;
    }

    const frameStartMs =
      typeof performance !== 'undefined' ? performance.now() : perfNow;

    this.syncBackingStore(targetDpr);

    const ctx = this.ctx;
    const camState = this.camera;
    const mapSize = snapshot.terrain.mapSize;

    ctx.setTransform(this.activeDpr, 0, 0, this.activeDpr, 0, 0);

    // Sky / park shell background
    ctx.fillStyle = SKY_BG_COLOR;
    ctx.fillRect(0, 0, this.viewport.width, this.viewport.height);

    // PASS 1: Cached Isometric Terrain (mowed grass, cliffs, cutaway slab, fence)
    this.terrainCache.draw(
      ctx,
      snapshot.terrain,
      camState,
      this.viewport,
      this.activeDpr,
      this.gestureMode === 'pinch',
      this.units,
    );

    // PASS 2: Painter-Sorted Supports, 5-Coaster Tracks, Stations, Trains & Crash Particles
    this.drawItems.length = 0;
    this.trainBadges.length = 0;
    this.rebuildClearanceMap(snapshot);

    for (let i = 0; i < snapshot.coasters.length; i++) {
      const coaster = snapshot.coasters[i]!;
      const isSelected = snapshot.selectedCoasterId === coaster.id;
      collectTrackDrawItems(
        coaster,
        snapshot.terrain,
        camState,
        this.viewport,
        snapshot.simTimeSeconds,
        isSelected,
        isSelected ? snapshot.selectedPieceIndex : null,
        this.drawItems,
        this.clearanceMap,
      );
      collectTrainDrawItems(
        coaster,
        camState,
        this.viewport,
        mapSize,
        snapshot.simTimeSeconds,
        wallTimeSec,
        this.drawItems,
        this.trainBadges,
      );
    }

    sortRenderItemsInPlace(this.drawItems);
    for (let i = 0; i < this.drawItems.length; i++) {
      this.drawItems[i]!.payload(ctx);
    }

    // PASS 3: Ghost Previews, Colliding Clearance Prisms, 3D Build Cursor, Height Poles & Badges
    renderOverlays(
      ctx,
      snapshot,
      camState,
      this.viewport,
      wallTimeSec,
      this.units,
      this.trainBadges,
    );

    // Record rendered scene state
    this.dirty = false;
    this.hasRenderedOnce = true;
    this.lastRenderPerfMs = perfNow;
    this.lastSimTimeSeconds = snapshot.simTimeSeconds;
    this.lastSceneHash = sceneInfo.hash;
    this.lastTerrainRef = snapshot.terrain;
    this.lastGhostPreviewRef = snapshot.ghostPreview;
    this.lastSelectedCoasterId = snapshot.selectedCoasterId;
    this.lastSelectedPieceIndex = snapshot.selectedPieceIndex;
    this.lastViewportW = this.viewport.width;
    this.lastViewportH = this.viewport.height;
    this.lastRenderedDpr = this.activeDpr;
    this.lastRenderedUnits = this.units;
    this.lastCamX = camState.x;
    this.lastCamY = camState.y;
    this.lastCamZoom = camState.zoom;
    this.lastCamRot = camState.rotation;
    this.lastCamFollow = camState.followCoasterId;
    this.lastCamHeightMarks = camState.showHeightMarkers;
    this.lastCamGForce = camState.showGForceOverlay;
    this.lastCamGrid = camState.showGrid;

    // Update EMA render duration & latch DPR cap down on slow software renderers
    const frameEndMs =
      typeof performance !== 'undefined' ? performance.now() : perfNow;
    const frameMs = Math.max(0, frameEndMs - frameStartMs);
    const cadencePenaltyMs =
      this.slowCadenceStreak >= 2
        ? activeCadenceMs > 65
          ? Math.min(80, activeCadenceMs * 0.72)
          : activeCadenceMs * 0.65
        : 0;
    const effectiveFrameMs = Math.max(frameMs, cadencePenaltyMs);
    this.emaRenderMs = this.emaRenderMs * 0.8 + effectiveFrameMs * 0.2;

    if (effectiveFrameMs > 45 || this.emaRenderMs > 32) {
      this.latchedDprCap = Math.min(this.latchedDprCap, 1.0);
      this.fastFrameStreak = 0;
    } else if (effectiveFrameMs > 28 || this.emaRenderMs > 22) {
      this.latchedDprCap = Math.min(this.latchedDprCap, 1.5);
      this.fastFrameStreak = 0;
    } else if (this.emaRenderMs > 16) {
      this.latchedDprCap = Math.min(this.latchedDprCap, 2);
      this.fastFrameStreak = 0;
    } else if (effectiveFrameMs < 8 && this.emaRenderMs < 10) {
      this.fastFrameStreak++;
      if (this.fastFrameStreak >= 60 && this.latchedDprCap < 3) {
        this.latchedDprCap = Math.min(3, this.latchedDprCap + 0.5);
        this.fastFrameStreak = 0;
      }
    } else {
      this.fastFrameStreak = 0;
    }
  }

  private isClearanceCacheValid(snapshot: RenderSnapshot): boolean {
    if (!this.hasClearanceCache) return false;
    const coasters = snapshot.coasters;
    if (coasters.length !== this.lastClearanceKey.length) return false;
    for (let i = 0; i < coasters.length; i++) {
      const c = coasters[i]!;
      const entry = this.lastClearanceKey[i]!;
      if (entry.id !== c.id || entry.len !== c.pieces.length) return false;
      const lastPiece =
        c.pieces.length > 0 ? c.pieces[c.pieces.length - 1]! : null;
      if (entry.lastPiece !== lastPiece) return false;
    }
    return true;
  }

  private rebuildClearanceMap(snapshot: RenderSnapshot): void {
    if (this.isClearanceCacheValid(snapshot)) {
      return;
    }
    this.clearanceMap.clear();
    this.lastClearanceKey.length = 0;
    for (let cIdx = 0; cIdx < snapshot.coasters.length; cIdx++) {
      const coaster = snapshot.coasters[cIdx]!;
      this.lastClearanceKey.push({
        id: coaster.id,
        len: coaster.pieces.length,
        lastPiece:
          coaster.pieces.length > 0
            ? coaster.pieces[coaster.pieces.length - 1]!
            : null,
      });
      for (let pIdx = 0; pIdx < coaster.pieces.length; pIdx++) {
        const piece = coaster.pieces[pIdx]!;
        for (let vIdx = 0; vIdx < piece.voxels.length; vIdx++) {
          const v = piece.voxels[vIdx]!;
          const key = `${v.x},${v.y}`;
          let arr = this.clearanceMap.get(key);
          if (!arr) {
            arr = [];
            this.clearanceMap.set(key, arr);
          }
          arr.push({
            coasterId: coaster.id,
            pieceIndex: piece.index,
            zMin: v.zMin,
            zMax: v.zMax,
          });
        }
      }
    }
    this.hasClearanceCache = true;
  }

  // --------------------------------------------------------------------------
  // RESIZE OBSERVER & ADAPTIVE DPR SCALING (<= 3x)
  // --------------------------------------------------------------------------

  private measureCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.viewport = { width: rect.width, height: rect.height };
    } else if (this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) {
      this.viewport = {
        width: this.canvas.clientWidth,
        height: this.canvas.clientHeight,
      };
    }
    this.dirty = true;
    this.syncBackingStore(this.computeTargetDpr());
  }

  private syncBackingStore(targetDpr: number): void {
    this.activeDpr = targetDpr;

    const targetW = Math.max(1, Math.round(this.viewport.width * targetDpr));
    const targetH = Math.max(1, Math.round(this.viewport.height * targetDpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.dirty = true;
    }
  }

  // --------------------------------------------------------------------------
  // UNIFIED POINTER EVENTS & GESTURE ARBITRATOR
  // --------------------------------------------------------------------------

  private getLocalPoint(e: { clientX: number; clientY: number }): {
    x: number;
    y: number;
  } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private safeSetCapture(pointerId: number): void {
    try {
      this.canvas.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic events or WebKit 27.2 edge cases
    }
  }

  private safeReleaseCapture(pointerId: number): void {
    try {
      if (this.canvas.hasPointerCapture?.(pointerId)) {
        this.canvas.releasePointerCapture?.(pointerId);
      }
    } catch {
      // Ignore if pointer already released or synthetic
    }
  }

  private initPinchAnchors(): void {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return;
    const a = pts[0]!;
    const b = pts[1]!;
    this.lastPinchMidX = (a.x + b.x) * 0.5;
    this.lastPinchMidY = (a.y + b.y) * 0.5;
    this.lastPinchDist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (this.destroyed) return;
    const pt = this.getLocalPoint(e);
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tracked: TrackedPointer = {
      id: e.pointerId,
      x: pt.x,
      y: pt.y,
      startX: pt.x,
      startY: pt.y,
      startTimeMs: nowMs,
      maxTravelPx: 0,
      pointerType: e.pointerType,
      button: e.button,
    };
    this.activePointers.set(e.pointerId, tracked);
    this.safeSetCapture(e.pointerId);

    if (this.activePointers.size >= 2) {
      this.hadMultiTouch = true;
      this.gestureMode = 'pinch';
      if (this.camera.followCoasterId !== null) {
        this.camera = { ...this.camera, followCoasterId: null };
      }
      this.initPinchAnchors();
    } else if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      // Middle or right mouse drag immediately enters pan mode
      this.hadMultiTouch = false;
      this.gestureMode = 'pan';
      if (this.camera.followCoasterId !== null) {
        this.camera = { ...this.camera, followCoasterId: null };
      }
    } else {
      this.hadMultiTouch = false;
      this.gestureMode = 'tap_pending';
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.destroyed) return;
    const tracked = this.activePointers.get(e.pointerId);
    if (!tracked) return;

    const pt = this.getLocalPoint(e);
    const dx = pt.x - tracked.x;
    const dy = pt.y - tracked.y;
    tracked.x = pt.x;
    tracked.y = pt.y;

    const travel = Math.hypot(pt.x - tracked.startX, pt.y - tracked.startY);
    if (travel > tracked.maxTravelPx) {
      tracked.maxTravelPx = travel;
    }

    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    const mapSize = snap.terrain.mapSize;

    // 2-finger pinch + simultaneous centroid pan
    if (this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const a = pts[0]!;
      const b = pts[1]!;
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));

      const panDx = midX - this.lastPinchMidX;
      const panDy = midY - this.lastPinchMidY;
      const scaleFactor = clamp(dist / Math.max(1, this.lastPinchDist), 0.5, 2.0);

      let nextCam = this.camera;
      if (nextCam.followCoasterId !== null) {
        nextCam = { ...nextCam, followCoasterId: null };
      }
      nextCam = panCamera(nextCam, panDx, panDy, mapSize);
      nextCam = zoomCameraAt(
        nextCam,
        scaleFactor,
        midX,
        midY,
        this.viewport.width,
        this.viewport.height,
        mapSize,
      );
      this.camera = nextCam;

      this.lastPinchMidX = midX;
      this.lastPinchMidY = midY;
      this.lastPinchDist = dist;
      this.emitCameraChange(false);
      return;
    }

    // Single pointer drag threshold check
    if (this.gestureMode === 'tap_pending' && tracked.maxTravelPx >= TAP_MAX_TRAVEL_PX) {
      this.gestureMode = 'pan';
      if (this.camera.followCoasterId !== null) {
        this.camera = { ...this.camera, followCoasterId: null };
      }
      // Apply accumulated travel cleanly on first transition
      this.camera = panCamera(
        this.camera,
        pt.x - tracked.startX,
        pt.y - tracked.startY,
        mapSize,
      );
      this.emitCameraChange(false);
      return;
    }

    if (this.gestureMode === 'pan') {
      this.camera = panCamera(this.camera, dx, dy, mapSize);
      this.emitCameraChange(false);
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (this.destroyed || !this.activePointers.has(e.pointerId)) {
      this.safeReleaseCapture(e.pointerId);
      return;
    }
    const tracked = this.activePointers.get(e.pointerId);
    this.activePointers.delete(e.pointerId);
    this.safeReleaseCapture(e.pointerId);

    // If 1 finger lifted during pinch, transition smoothly to pan with zero jump
    if (this.activePointers.size === 1) {
      this.gestureMode = 'pan';
      const remaining = Array.from(this.activePointers.values())[0]!;
      remaining.startX = remaining.x;
      remaining.startY = remaining.y;
      return;
    }

    if (this.activePointers.size >= 2) {
      this.initPinchAnchors();
      return;
    }

    // All pointers lifted
    const wasMode = this.gestureMode;
    this.gestureMode = 'idle';

    if (tracked && wasMode === 'tap_pending' && !this.hadMultiTouch) {
      const nowMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = nowMs - tracked.startTimeMs;
      const isPrimary =
        tracked.pointerType !== 'mouse' || tracked.button === 0;

      if (
        isPrimary &&
        tracked.maxTravelPx < TAP_MAX_TRAVEL_PX &&
        durationMs < TAP_MAX_DURATION_MS
      ) {
        this.handleTap(tracked.x, tracked.y);
      }
    }

    if (wasMode === 'pan' || wasMode === 'pinch') {
      this.dirty = true;
      this.emitCameraChange(true);
    }
    this.hadMultiTouch = false;
  };

  private readonly handlePointerCancel = (e: PointerEvent): void => {
    if (this.destroyed || !this.activePointers.has(e.pointerId)) return;
    const wasMode = this.gestureMode;
    this.activePointers.delete(e.pointerId);
    this.safeReleaseCapture(e.pointerId);
    if (this.activePointers.size === 0) {
      this.gestureMode = 'idle';
      this.hadMultiTouch = false;
      if (wasMode === 'pan' || wasMode === 'pinch') {
        this.dirty = true;
      }
    } else if (this.activePointers.size === 1) {
      this.gestureMode = 'pan';
      const remaining = Array.from(this.activePointers.values())[0]!;
      remaining.startX = remaining.x;
      remaining.startY = remaining.y;
    } else {
      this.initPinchAnchors();
    }
  };

  private handleTap(sx: number, sy: number): void {
    const snapshot = this.getSnapshot();
    if (!snapshot || !snapshot.terrain) return;
    const mapSize = snapshot.terrain.mapSize;

    // 1. Track hit-test takes precedence over terrain tile picking
    const trackHit = pickTrackPiece(
      sx,
      sy,
      snapshot.coasters,
      this.camera,
      mapSize,
      TRACK_TAP_HIT_RADIUS_PX,
      this.viewport,
    );
    if (trackHit) {
      this.onTrackTap(trackHit.coasterId, trackHit.pieceIndex);
      return;
    }

    // 2. Fall back to front-to-back elevated terrain picking
    const tileHit = screenToTerrainTile(
      sx,
      sy,
      snapshot.terrain,
      this.camera,
      this.viewport,
    );
    if (tileHit) {
      this.onTileTap(tileHit.x, tileHit.y, tileHit.z);
    }
  }

  private readonly handleWheel = (e: WheelEvent): void => {
    if (this.destroyed) return;
    e.preventDefault();
    const snap = this.getSnapshot();
    if (!snap || !snap.terrain) return;
    const pt = this.getLocalPoint(e);
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
    this.camera = zoomCameraAt(
      this.camera,
      factor,
      pt.x,
      pt.y,
      this.viewport.width,
      this.viewport.height,
      snap.terrain.mapSize,
    );
    this.emitCameraChange(false);
  };

  private readonly handlePreventDefault = (e: Event): void => {
    e.preventDefault();
  };

  private readonly handleWindowResize = (): void => {
    if (this.destroyed) return;
    this.measureCanvas();
  };

  private emitCameraChange(immediate: boolean, nowMs?: number): void {
    if (!this.onCameraChange) return;
    const t =
      nowMs ??
      (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (!immediate && t - this.lastCameraEmitMs < CAMERA_EMIT_THROTTLE_MS) {
      return;
    }
    this.lastCameraEmitMs = t;
    this.onCameraChange({ ...this.camera });
  }

  private attachListeners(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('lostpointercapture', this.handlePointerCancel);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.handlePreventDefault);
    this.canvas.addEventListener('gesturestart', this.handlePreventDefault, {
      passive: false,
    });
    this.canvas.addEventListener('gesturechange', this.handlePreventDefault, {
      passive: false,
    });

    if (typeof ResizeObserver !== 'undefined') {
      const target = this.canvas.parentElement ?? this.canvas;
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.destroyed) {
          this.measureCanvas();
        }
      });
      this.resizeObserver.observe(target);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleWindowResize);
    }
  }

  // --------------------------------------------------------------------------
  // DETERMINISTIC TEARDOWN
  // --------------------------------------------------------------------------

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('lostpointercapture', this.handlePointerCancel);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('contextmenu', this.handlePreventDefault);
    this.canvas.removeEventListener('gesturestart', this.handlePreventDefault);
    this.canvas.removeEventListener('gesturechange', this.handlePreventDefault);

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleWindowResize);
    }

    this.activePointers.clear();
    this.drawItems.length = 0;
    this.trainBadges.length = 0;
    this.clearanceMap.clear();
    this.terrainCache.dispose();
  }
}
