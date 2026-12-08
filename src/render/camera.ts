import type { CameraState, RenderSnapshot } from '@engine/types';
import {
  HALF_TILE_H,
  HALF_TILE_W,
  STEP_Z,
  TILE_H,
  TILE_W,
  normalizeRotation,
  rotateWorldToCamera,
  unrotateCameraToWorld,
} from './projection';

// ============================================================================
// CAMERA CONSTANTS
// ============================================================================

export const MIN_ZOOM = 0.45;
export const MAX_ZOOM = 2.75;
export const DEFAULT_ZOOM = 1.0;
export const ZOOM_STEP_FACTOR = 1.25;
export const MAX_DPR = 3;
export const ADAPTIVE_DPR_CAP = 2;
export const SLOW_FRAME_THRESHOLD_MS = 16.5;
export const SEVERE_FRAME_THRESHOLD_MS = 28.0;
export const CRITICAL_FRAME_THRESHOLD_MS = 45.0;
export const EXTREME_FRAME_THRESHOLD_MS = 70.0;
export const FOLLOW_LERP_RATE = 8.0;
export const PAN_BOUNDS_MARGIN = 4;

function clamp(v: number, min: number, max: number): number {
  if (Number.isNaN(v)) return min;
  return v < min ? min : v > max ? max : v;
}

// ============================================================================
// PURE IMMUTABLE CAMERA OPERATIONS (ZERO DOM / CANVAS IMPORTS)
// ============================================================================

/** Creates an initial CameraState focused on the center of the park. */
export function createCamera(
  mapSize: number,
  viewportW?: number,
  viewportH?: number,
): CameraState {
  const zoom =
    viewportW !== undefined &&
    viewportH !== undefined &&
    Number.isFinite(viewportW) &&
    Number.isFinite(viewportH) &&
    viewportW > 0 &&
    viewportH > 0
      ? clamp(Math.min(viewportW, viewportH) / (TILE_W * 6.5), MIN_ZOOM, 1.15)
      : DEFAULT_ZOOM;

  return {
    x: mapSize * 0.5,
    y: mapSize * 0.5,
    zoom,
    rotation: 0,
    followCoasterId: null,
    showHeightMarkers: false,
    showGForceOverlay: false,
    showGrid: true,
  };
}

/**
 * Pans the camera by a CSS-pixel screen delta (dx, dy) so that dragging right
 * moves the rendered park right by +dx and dragging down moves it down by +dy.
 */
export function panCamera(
  cam: CameraState,
  dx: number,
  dy: number,
  mapSize?: number,
): CameraState {
  if (
    !Number.isFinite(cam.x) ||
    !Number.isFinite(cam.y) ||
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(cam.zoom) ||
    cam.zoom <= 0 ||
    (dx === 0 && dy === 0)
  ) {
    return cam;
  }
  const a = -dx / (HALF_TILE_W * cam.zoom);
  const b = -dy / (HALF_TILE_H * cam.zoom);
  const dCamRx = (a + b) * 0.5;
  const dCamRy = (b - a) * 0.5;
  if (!Number.isFinite(dCamRx) || !Number.isFinite(dCamRy)) {
    return cam;
  }
  const delta = unrotateCameraToWorld(dCamRx, dCamRy, 0, 0, cam.rotation);
  if (!Number.isFinite(delta.wx) || !Number.isFinite(delta.wy)) {
    return cam;
  }

  let nextX = cam.x + delta.wx;
  let nextY = cam.y + delta.wy;
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    return cam;
  }
  if (mapSize !== undefined && Number.isFinite(mapSize) && mapSize > 0) {
    nextX = clamp(nextX, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN);
    nextY = clamp(nextY, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN);
  }
  return { ...cam, x: nextX, y: nextY };
}

/**
 * Zooms the camera by `factor` (clamped strictly to [MIN_ZOOM, MAX_ZOOM]) while
 * keeping the ground-plane world point under screen point (anchorSx, anchorSy) stationary.
 */
export function zoomCameraAt(
  cam: CameraState,
  factor: number,
  anchorSx: number,
  anchorSy: number,
  viewportW = 0,
  viewportH = 0,
  mapSize?: number,
): CameraState {
  if (
    !Number.isFinite(cam.x) ||
    !Number.isFinite(cam.y) ||
    !Number.isFinite(factor) ||
    factor <= 0 ||
    !Number.isFinite(cam.zoom) ||
    cam.zoom <= 0 ||
    !Number.isFinite(anchorSx) ||
    !Number.isFinite(anchorSy) ||
    !Number.isFinite(viewportW) ||
    !Number.isFinite(viewportH)
  ) {
    return cam;
  }

  const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  if (Math.abs(nextZoom - cam.zoom) <= 1e-12) {
    return cam;
  }

  const ox = anchorSx - viewportW * 0.5;
  const oy = anchorSy - viewportH * 0.5;
  const invScaleDelta = 1 / cam.zoom - 1 / nextZoom;
  const a = (ox / HALF_TILE_W) * invScaleDelta;
  const b = (oy / HALF_TILE_H) * invScaleDelta;
  const dCamRx = (a + b) * 0.5;
  const dCamRy = (b - a) * 0.5;
  if (!Number.isFinite(dCamRx) || !Number.isFinite(dCamRy)) {
    return cam;
  }
  const delta = unrotateCameraToWorld(dCamRx, dCamRy, 0, 0, cam.rotation);
  if (!Number.isFinite(delta.wx) || !Number.isFinite(delta.wy)) {
    return cam;
  }

  let nextX = cam.x + delta.wx;
  let nextY = cam.y + delta.wy;
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    return cam;
  }
  if (mapSize !== undefined && Number.isFinite(mapSize) && mapSize > 0) {
    nextX = clamp(nextX, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN);
    nextY = clamp(nextY, -PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN);
  }
  return { ...cam, x: nextX, y: nextY, zoom: nextZoom };
}

/** Rotates camera 90° clockwise with 0.0 px drift at the world focus point. */
export function rotateCameraCW(cam: CameraState): CameraState {
  return { ...cam, rotation: normalizeRotation(cam.rotation + 1) };
}

/** Rotates camera 90° counter-clockwise with 0.0 px drift at the world focus point. */
export function rotateCameraCCW(cam: CameraState): CameraState {
  return { ...cam, rotation: normalizeRotation(cam.rotation - 1) };
}

/**
 * Centers the camera focus so elevated world point (wx, wy, wz) projects to
 * exact viewport center (viewportW / 2, viewportH / 2) across all 4 rotations.
 */
export function centerCameraOn(
  cam: CameraState,
  wx: number,
  wy: number,
  wz: number,
  mapSize: number,
  viewportW?: number,
  viewportH?: number,
): CameraState {
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const rot = normalizeRotation(cam.rotation);
  const r = rotateWorldToCamera(wx, wy, cx, cy, rot);
  const zShift = wz * (STEP_Z / TILE_H);
  const focus = unrotateCameraToWorld(r.rx - zShift, r.ry - zShift, cx, cy, rot);
  void viewportW;
  void viewportH;
  return { ...cam, x: focus.wx, y: focus.wy };
}

/**
 * Smoothly tracks the active train's lead car when camera.followCoasterId is set.
 * Uses frame-rate-independent exponential smoothing.
 */
export function updateFollowTrainCamera(
  cam: CameraState,
  snapshot: RenderSnapshot,
  dt: number,
  viewportW?: number,
  viewportH?: number,
): CameraState {
  if (!cam.followCoasterId || !Number.isFinite(dt) || dt <= 0) {
    return cam;
  }

  const coaster = snapshot.coasters.find((c) => c.id === cam.followCoasterId);
  if (!coaster || coaster.trains.length === 0) {
    return cam;
  }

  const activeTrain =
    coaster.trains.find(
      (t) =>
        t.cars.length > 0 &&
        (t.status === 'travelling' ||
          t.status === 'departing' ||
          t.status === 'arriving' ||
          t.status === 'flying_off'),
    ) ?? coaster.trains.find((t) => t.cars.length > 0);

  if (!activeTrain || activeTrain.cars.length === 0) {
    return cam;
  }

  const lead = activeTrain.cars[0]!;
  const target = centerCameraOn(
    cam,
    lead.x,
    lead.y,
    lead.z,
    snapshot.terrain.mapSize,
    viewportW,
    viewportH,
  );

  const clampedDt = clamp(dt, 0, 0.25);
  const alpha = 1 - Math.exp(-FOLLOW_LERP_RATE * clampedDt);
  return {
    ...cam,
    x: cam.x + (target.x - cam.x) * alpha,
    y: cam.y + (target.y - cam.y) * alpha,
  };
}

/** Computes an adaptive canvas DPR capped at MAX_DPR (3x) with frame-time downgrade protection. */
export function computeEffectiveDpr(
  rawDpr: number,
  isInteracting: boolean,
  lastFrameMs?: number,
): number {
  const safeDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  const clamped = Math.min(Math.max(safeDpr, 1), MAX_DPR);
  if (lastFrameMs !== undefined && Number.isFinite(lastFrameMs)) {
    if (lastFrameMs > EXTREME_FRAME_THRESHOLD_MS) {
      return Math.min(clamped, 1);
    }
    if (lastFrameMs > CRITICAL_FRAME_THRESHOLD_MS) {
      return Math.min(clamped, 1.5);
    }
    if (isInteracting && lastFrameMs > SLOW_FRAME_THRESHOLD_MS) {
      return Math.min(clamped, ADAPTIVE_DPR_CAP);
    }
    if (lastFrameMs > SEVERE_FRAME_THRESHOLD_MS) {
      return Math.min(clamped, ADAPTIVE_DPR_CAP);
    }
  }
  return clamped;
}
