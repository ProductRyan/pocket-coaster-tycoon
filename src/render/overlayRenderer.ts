import type {
  CameraState,
  GhostPreview,
  ParkTerrain,
  PlacedTrackPiece,
  RenderSnapshot,
  TrackCursor,
} from '@engine/types';
import {
  cursorToWorldEdgePoint,
  projectTileDiamond,
  worldToScreen,
} from './projection';
import type { ScreenPoint, ViewportSize } from './projection';
import { getTerrainZ } from './terrainRenderer';
import { computeRightVector, offsetFrameToWorld } from './trackRenderer';
import type { TrainStatusBadge } from './trainRenderer';

// ============================================================================
// FORMATTING HELPERS
// ============================================================================

/** Formats a world wz elevation (1 wz = 0.75m = 2.5ft) for RCT height markers. */
export function formatElevation(
  wz: number,
  units: 'imperial' | 'metric',
): string {
  if (units === 'metric') {
    const meters = wz * 0.75;
    return Number.isInteger(meters)
      ? `${meters.toFixed(0)} m`
      : `${meters.toFixed(1)} m`;
  }
  return `${Math.round(wz * 2.5)} ft`;
}

function formatMoneyCompact(cents: number): string {
  const dollars = Math.round(cents / 100);
  return `$${dollars.toLocaleString('en-US')}`;
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  bgColor: string,
  borderColor: string,
  textColor: string,
  font: string,
  padX = 6,
  padY = 3,
): void {
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const w = metrics.width + padX * 2;
  const h = 14 + padY * 2;
  const x = cx - w * 0.5;
  const y = cy - h * 0.5;
  const r = h * 0.5;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();

  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 0.5);
}

// ============================================================================
// 1. GHOST PLACEMENT PREVIEW & COLLIDING CLEARANCE PRISMS (REND-10)
// ============================================================================

function drawGhostPiece(
  ctx: CanvasRenderingContext2D,
  piece: PlacedTrackPiece,
  valid: boolean,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  wallTimeSec: number,
): void {
  const mapSize = terrain.mapSize;
  const zoom = camera.zoom;
  const samples = piece.samples;
  const pulse = 0.5 + 0.5 * Math.sin(wallTimeSec * 8);
  const alpha = valid ? 0.72 : 0.45 + 0.25 * pulse;

  const railStroke = valid ? '#22d3ee' : '#f87171';
  const deckFill = valid
    ? 'rgba(16, 185, 129, 0.28)'
    : 'rgba(239, 68, 68, 0.34)';
  const supportStroke = valid
    ? 'rgba(52, 211, 153, 0.42)'
    : 'rgba(248, 113, 113, 0.45)';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (samples.length >= 2) {
    const leftPts: ScreenPoint[] = [];
    const rightPts: ScreenPoint[] = [];
    const centerPts: ScreenPoint[] = [];

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]!;
      const r = computeRightVector(s.tx, s.ty, s.tz, s.ux, s.uy, s.uz);
      const wl = offsetFrameToWorld(
        s.x,
        s.y,
        s.z,
        s.tx,
        s.ty,
        s.tz,
        r.rx,
        r.ry,
        r.rz,
        s.ux,
        s.uy,
        s.uz,
        0,
        -0.55,
        0,
      );
      const wr = offsetFrameToWorld(
        s.x,
        s.y,
        s.z,
        s.tx,
        s.ty,
        s.tz,
        r.rx,
        r.ry,
        r.rz,
        s.ux,
        s.uy,
        s.uz,
        0,
        0.55,
        0,
      );
      leftPts.push(worldToScreen(wl.wx, wl.wy, wl.wz, camera, mapSize, viewport));
      rightPts.push(worldToScreen(wr.wx, wr.wy, wr.wz, camera, mapSize, viewport));
      centerPts.push(worldToScreen(s.x, s.y, s.z, camera, mapSize, viewport));
    }

    // Dashed ghost support line at piece midpoint down to terrainZ
    const midS = samples[Math.floor(samples.length * 0.5)]!;
    const groundZ = getTerrainZ(terrain, Math.floor(midS.x), Math.floor(midS.y));
    if (midS.z > groundZ + 0.5) {
      const topP = worldToScreen(midS.x, midS.y, midS.z, camera, mapSize, viewport);
      const botP = worldToScreen(midS.x, midS.y, groundZ, camera, mapSize, viewport);
      ctx.strokeStyle = supportStroke;
      ctx.lineWidth = Math.max(1.2, 1.8 * zoom);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(topP.sx, topP.sy);
      ctx.lineTo(botP.sx, botP.sy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Semi-transparent deck ribbon
    ctx.fillStyle = deckFill;
    ctx.beginPath();
    ctx.moveTo(leftPts[0]!.sx, leftPts[0]!.sy);
    for (let i = 1; i < leftPts.length; i++) {
      ctx.lineTo(leftPts[i]!.sx, leftPts[i]!.sy);
    }
    for (let i = rightPts.length - 1; i >= 0; i--) {
      ctx.lineTo(rightPts[i]!.sx, rightPts[i]!.sy);
    }
    ctx.closePath();
    ctx.fill();

    // Translucent rails
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = railStroke;
    ctx.lineWidth = Math.max(1.6, 2.4 * zoom);
    ctx.beginPath();
    ctx.moveTo(leftPts[0]!.sx, leftPts[0]!.sy);
    for (let i = 1; i < leftPts.length; i++) {
      ctx.lineTo(leftPts[i]!.sx, leftPts[i]!.sy);
    }
    ctx.moveTo(rightPts[0]!.sx, rightPts[0]!.sy);
    for (let i = 1; i < rightPts.length; i++) {
      ctx.lineTo(rightPts[i]!.sx, rightPts[i]!.sy);
    }
    ctx.stroke();

    // Cross-ties
    ctx.lineWidth = Math.max(1, 1.3 * zoom);
    const step = Math.max(1, Math.floor(samples.length / 4));
    ctx.beginPath();
    for (let i = 0; i < samples.length; i += step) {
      ctx.moveTo(leftPts[i]!.sx, leftPts[i]!.sy);
      ctx.lineTo(rightPts[i]!.sx, rightPts[i]!.sy);
    }
    ctx.stroke();

    // Directional chevron on piece midpoint
    const midIdx = Math.floor(centerPts.length * 0.5);
    if (midIdx > 0 && midIdx < centerPts.length) {
      const prev = centerPts[midIdx - 1]!;
      const cur = centerPts[midIdx]!;
      const dx = cur.sx - prev.sx;
      const dy = cur.sy - prev.sy;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        const ux = dx / len;
        const uy = dy / len;
        const sz = Math.max(3, 4.5 * zoom);
        ctx.strokeStyle = valid ? '#ecfeff' : '#fee2e2';
        ctx.lineWidth = Math.max(1.2, 1.8 * zoom);
        ctx.beginPath();
        ctx.moveTo(cur.sx - ux * sz - uy * sz * 0.65, cur.sy - uy * sz + ux * sz * 0.65);
        ctx.lineTo(cur.sx + ux * sz * 0.5, cur.sy + uy * sz * 0.5);
        ctx.lineTo(cur.sx - ux * sz + uy * sz * 0.65, cur.sy - uy * sz - ux * sz * 0.65);
        ctx.stroke();
      }
    }
  } else {
    // Fallback if piece has no samples
    const p0 = cursorToWorldEdgePoint(piece.entry);
    const p1 = cursorToWorldEdgePoint(piece.exit);
    const s0 = worldToScreen(p0.x, p0.y, p0.z, camera, mapSize, viewport);
    const s1 = worldToScreen(p1.x, p1.y, p1.z, camera, mapSize, viewport);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = railStroke;
    ctx.lineWidth = Math.max(2, 3.5 * zoom);
    ctx.beginPath();
    ctx.moveTo(s0.sx, s0.sy);
    ctx.lineTo(s1.sx, s1.sy);
    ctx.stroke();
  }

  ctx.restore();
}

function renderGhostPreview(
  ctx: CanvasRenderingContext2D,
  ghost: GhostPreview,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  wallTimeSec: number,
): void {
  const mapSize = terrain.mapSize;
  const zoom = camera.zoom;

  for (let i = 0; i < ghost.pieces.length; i++) {
    drawGhostPiece(
      ctx,
      ghost.pieces[i]!,
      ghost.valid,
      terrain,
      camera,
      viewport,
      wallTimeSec,
    );
  }

  // Multi-piece Auto-Complete chain summary pill
  if (ghost.valid && ghost.pieces.length > 1) {
    const midPiece = ghost.pieces[Math.floor(ghost.pieces.length * 0.5)]!;
    const anchor =
      midPiece.samples.length > 0
        ? midPiece.samples[Math.floor(midPiece.samples.length * 0.5)]!
        : cursorToWorldEdgePoint(midPiece.entry);
    const pt = worldToScreen(anchor.x, anchor.y, anchor.z + 2.5, camera, mapSize, viewport);
    const label = `${ghost.pieces.length} pcs · ${formatMoneyCompact(ghost.costCents)}`;
    drawRoundedPill(
      ctx,
      pt.sx,
      pt.sy,
      label,
      'rgba(6, 78, 59, 0.92)',
      '#34d399',
      '#ecfdf5',
      '700 11px -apple-system, BlinkMacSystemFont, sans-serif',
      8,
      3,
    );
  }

  // Colliding tiles highlight: pulsing crimson diamond + [z, z+3] clearance prism + red X
  if (!ghost.valid && ghost.collidingTiles.length > 0) {
    const pulse = 0.5 + 0.5 * Math.sin(wallTimeSec * 8);
    ctx.save();
    for (let i = 0; i < ghost.collidingTiles.length; i++) {
      const tile = ghost.collidingTiles[i]!;
      const botD = projectTileDiamond(tile.x, tile.y, tile.z, camera, mapSize, viewport);
      const topD = projectTileDiamond(tile.x, tile.y, tile.z + 3, camera, mapSize, viewport);

      // Pulsing crimson tile fill
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.24 + 0.2 * pulse).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(botD.top.sx, botD.top.sy);
      ctx.lineTo(botD.right.sx, botD.right.sy);
      ctx.lineTo(botD.bottom.sx, botD.bottom.sy);
      ctx.lineTo(botD.left.sx, botD.left.sy);
      ctx.closePath();
      ctx.fill();

      // Wireframe clearance prism [z, z + 3]
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = Math.max(1.2, 1.6 * Math.min(1.4, zoom));
      ctx.beginPath();
      // Bottom diamond
      ctx.moveTo(botD.top.sx, botD.top.sy);
      ctx.lineTo(botD.right.sx, botD.right.sy);
      ctx.lineTo(botD.bottom.sx, botD.bottom.sy);
      ctx.lineTo(botD.left.sx, botD.left.sy);
      ctx.closePath();
      // Top diamond
      ctx.moveTo(topD.top.sx, topD.top.sy);
      ctx.lineTo(topD.right.sx, topD.right.sy);
      ctx.lineTo(topD.bottom.sx, topD.bottom.sy);
      ctx.lineTo(topD.left.sx, topD.left.sy);
      ctx.closePath();
      // Vertical edges
      ctx.moveTo(botD.top.sx, botD.top.sy);
      ctx.lineTo(topD.top.sx, topD.top.sy);
      ctx.moveTo(botD.right.sx, botD.right.sy);
      ctx.lineTo(topD.right.sx, topD.right.sy);
      ctx.moveTo(botD.bottom.sx, botD.bottom.sy);
      ctx.lineTo(topD.bottom.sx, topD.bottom.sy);
      ctx.moveTo(botD.left.sx, botD.left.sy);
      ctx.lineTo(topD.left.sx, topD.left.sy);
      ctx.stroke();

      // Crisp red X across tile surface
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = Math.max(1.4, 2.0 * Math.min(1.3, zoom));
      ctx.beginPath();
      ctx.moveTo(botD.top.sx, botD.top.sy);
      ctx.lineTo(botD.bottom.sx, botD.bottom.sy);
      ctx.moveTo(botD.left.sx, botD.left.sy);
      ctx.lineTo(botD.right.sx, botD.right.sy);
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ============================================================================
// 2. ACTIVE BUILD CURSOR 3D DIRECTIONAL ARROW (HEADING + SLOPE + BANK)
// ============================================================================

function cursorFrameVectors(cursor: TrackCursor): {
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
} {
  let hx = 1;
  let hy = 0;
  switch (cursor.heading) {
    case 0:
      hx = 1;
      hy = 0;
      break;
    case 1:
      hx = 0;
      hy = 1;
      break;
    case 2:
      hx = -1;
      hy = 0;
      break;
    case 3:
      hx = 0;
      hy = -1;
      break;
  }

  const pitchRad =
    cursor.slope === 2
      ? Math.atan(2)
      : cursor.slope === 1
        ? Math.atan(0.5)
        : cursor.slope === -1
          ? -Math.atan(0.5)
          : cursor.slope === -2
            ? -Math.atan(2)
            : 0;
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const tx = hx * cp;
  const ty = hy * cp;
  const tz = sp;

  // Unbanked up & right
  const r0 = computeRightVector(tx, ty, tz, 0, 0, 1);
  // u0 = T x R0 (left-handed)
  const u0x = ty * r0.rz - tz * r0.ry;
  const u0y = tz * r0.rx - tx * r0.rz;
  const u0z = tx * r0.ry - ty * r0.rx;

  // Apply bank roll (±45°)
  const rollRad = cursor.bank * (Math.PI / 4);
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);
  const rx = r0.rx * cr - u0x * sr;
  const ry = r0.ry * cr - u0y * sr;
  const rz = r0.rz * cr - u0z * sr;
  const ux = r0.rx * sr + u0x * cr;
  const uy = r0.ry * sr + u0y * cr;
  const uz = r0.rz * sr + u0z * cr;

  return { tx, ty, tz, rx, ry, rz, ux, uy, uz };
}

function renderBuildCursor(
  ctx: CanvasRenderingContext2D,
  cursor: TrackCursor,
  ghost: GhostPreview | null,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  wallTimeSec: number,
): void {
  const mapSize = terrain.mapSize;
  const zoom = camera.zoom;

  const firstSample = ghost?.pieces[0]?.samples[0];
  const anchor = firstSample
    ? { x: firstSample.x, y: firstSample.y, z: firstSample.z }
    : cursorToWorldEdgePoint(cursor);
  const tx = Math.max(0, Math.min(mapSize - 1, Math.floor(anchor.x)));
  const ty = Math.max(0, Math.min(mapSize - 1, Math.floor(anchor.y)));
  const groundZ = getTerrainZ(terrain, tx, ty);

  // 1. Vertical ground reference drop-line + glowing gold ground diamond
  const groundPt = worldToScreen(anchor.x, anchor.y, groundZ, camera, mapSize, viewport);
  const cursorPt = worldToScreen(anchor.x, anchor.y, anchor.z, camera, mapSize, viewport);

  ctx.save();
  if (anchor.z > groundZ + 0.1) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
    ctx.lineWidth = Math.max(1.2, 1.5 * zoom);
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cursorPt.sx, cursorPt.sy);
    ctx.lineTo(groundPt.sx, groundPt.sy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Ground gold diamond ring
  const dRadX = Math.max(5, 8 * zoom);
  const dRadY = Math.max(2.5, 4 * zoom);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = Math.max(1.2, 1.6 * zoom);
  ctx.beginPath();
  ctx.moveTo(groundPt.sx, groundPt.sy - dRadY);
  ctx.lineTo(groundPt.sx + dRadX, groundPt.sy);
  ctx.lineTo(groundPt.sx, groundPt.sy + dRadY);
  ctx.lineTo(groundPt.sx - dRadX, groundPt.sy);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 2. Bobbing 3D directional gold arrow
  const bobWz = 0.35 + 0.22 * Math.sin(wallTimeSec * 5.0);
  const frame = cursorFrameVectors(cursor);

  const projArrow = (dfM: number, drM: number, duM: number): ScreenPoint => {
    const w = offsetFrameToWorld(
      anchor.x,
      anchor.y,
      anchor.z + bobWz,
      frame.tx,
      frame.ty,
      frame.tz,
      frame.rx,
      frame.ry,
      frame.rz,
      frame.ux,
      frame.uy,
      frame.uz,
      dfM,
      drM,
      duM,
    );
    return worldToScreen(w.wx, w.wy, w.wz, camera, mapSize, viewport);
  };

  // 7-point 3D arrow polygon (shaft + wide head)
  const pTailL = projArrow(-0.4, -0.22, 0.15);
  const pShaftL = projArrow(0.55, -0.22, 0.15);
  const pWingL = projArrow(0.55, -0.62, 0.15);
  const pTip = projArrow(1.45, 0, 0.15);
  const pWingR = projArrow(0.55, 0.62, 0.15);
  const pShaftR = projArrow(0.55, 0.22, 0.15);
  const pTailR = projArrow(-0.4, 0.22, 0.15);

  ctx.beginPath();
  ctx.moveTo(pTailL.sx, pTailL.sy);
  ctx.lineTo(pShaftL.sx, pShaftL.sy);
  ctx.lineTo(pWingL.sx, pWingL.sy);
  ctx.lineTo(pTip.sx, pTip.sy);
  ctx.lineTo(pWingR.sx, pWingR.sy);
  ctx.lineTo(pShaftR.sx, pShaftR.sy);
  ctx.lineTo(pTailR.sx, pTailR.sy);
  ctx.closePath();

  ctx.fillStyle = '#fbbf24';
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = Math.max(1.5, 2.0 * Math.min(1.3, zoom));
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// 3. CLASSIC RCT VERTICAL HEIGHT POLES & DECLUTTERED BADGES (REND-10)
// ============================================================================

function renderHeightMarkers(
  ctx: CanvasRenderingContext2D,
  snapshot: RenderSnapshot,
  camera: CameraState,
  viewport: ViewportSize,
  units: 'imperial' | 'metric',
): void {
  const terrain = snapshot.terrain;
  const mapSize = terrain.mapSize;
  const placedBadges: Array<{ x: number; y: number }> = [];
  const MIN_DIST_PX = 38;

  const canPlace = (sx: number, sy: number): boolean => {
    if (
      sx < 24 ||
      sx > viewport.width - 24 ||
      sy < 20 ||
      sy > viewport.height - 20
    ) {
      return false;
    }
    for (let i = 0; i < placedBadges.length; i++) {
      const b = placedBadges[i]!;
      if (Math.hypot(sx - b.x, sy - b.y) < MIN_DIST_PX) {
        return false;
      }
    }
    return true;
  };

  const drawPoleAndBadge = (
    wx: number,
    wy: number,
    wz: number,
    isCursor: boolean,
  ): void => {
    const tx = Math.max(0, Math.min(mapSize - 1, Math.floor(wx)));
    const ty = Math.max(0, Math.min(mapSize - 1, Math.floor(wy)));
    const groundZ = getTerrainZ(terrain, tx, ty);
    const topP = worldToScreen(wx, wy, wz, camera, mapSize, viewport);
    const botP = worldToScreen(wx, wy, groundZ, camera, mapSize, viewport);
    const badgeY = topP.sy - 14;

    if (!isCursor && !canPlace(topP.sx, badgeY)) {
      return;
    }
    placedBadges.push({ x: topP.sx, y: badgeY });

    ctx.save();
    if (wz > groundZ + 0.25) {
      ctx.strokeStyle = isCursor
        ? 'rgba(251, 191, 36, 0.78)'
        : 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = isCursor ? 1.5 : 1.1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(topP.sx, topP.sy);
      ctx.lineTo(botP.sx, botP.sy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawRoundedPill(
      ctx,
      topP.sx,
      badgeY,
      formatElevation(wz, units),
      isCursor ? 'rgba(15, 23, 42, 0.90)' : 'rgba(15, 23, 42, 0.82)',
      isCursor ? '#fbbf24' : 'rgba(255, 255, 255, 0.35)',
      isCursor ? '#fef3c7' : '#f8fafc',
      isCursor
        ? '700 11px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '700 10px ui-monospace, SFMono-Regular, Menlo, monospace',
      5,
      2,
    );
    ctx.restore();
  };

  // Highest priority: build cursor height pole
  if (snapshot.buildCursor) {
    const firstSample = snapshot.ghostPreview?.pieces[0]?.samples[0];
    const anchor = firstSample
      ? { x: firstSample.x, y: firstSample.y, z: firstSample.z }
      : cursorToWorldEdgePoint(snapshot.buildCursor);
    drawPoleAndBadge(anchor.x, anchor.y, anchor.z, true);
  }

  // Coaster elevated support poles: prioritize station entry, peaks/valleys, loop/corkscrew apexes
  interface MarkerCandidate {
    x: number;
    y: number;
    z: number;
    priority: number;
  }

  const candidates: MarkerCandidate[] = [];
  for (let cIdx = 0; cIdx < snapshot.coasters.length; cIdx++) {
    const coaster = snapshot.coasters[cIdx]!;
    const pieces = coaster.pieces;
    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const piece = pieces[pIdx]!;
      if (piece.samples.length === 0) continue;

      const isSpecial =
        piece.type === 'loop_l' ||
        piece.type === 'loop_r' ||
        piece.type === 'corkscrew_l' ||
        piece.type === 'corkscrew_r';

      // Pick highest point for loops/corkscrews, else piece midpoint
      let sample = piece.samples[Math.floor(piece.samples.length * 0.5)]!;
      if (isSpecial) {
        for (let sIdx = 0; sIdx < piece.samples.length; sIdx++) {
          if (piece.samples[sIdx]!.z > sample.z) {
            sample = piece.samples[sIdx]!;
          }
        }
      }

      const groundZ = getTerrainZ(terrain, Math.floor(sample.x), Math.floor(sample.y));
      if (sample.z <= groundZ + 1) continue;

      let priority = 0;
      if (piece.index === 0) {
        priority = 3; // station entry
      } else if (isSpecial) {
        priority = 3; // inversion apex
      } else {
        const prevZ = pieces[pIdx - 1]?.entry.z ?? sample.z;
        const nextZ = pieces[pIdx + 1]?.exit.z ?? sample.z;
        const isPeakOrValley =
          (sample.z > prevZ && sample.z >= nextZ) ||
          (sample.z < prevZ && sample.z <= nextZ);
        if (isPeakOrValley) {
          priority = 2;
        } else if (pIdx % 3 === 0) {
          priority = 1;
        }
      }

      if (priority > 0) {
        candidates.push({ x: sample.x, y: sample.y, z: sample.z, priority });
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority || b.z - a.z);
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    drawPoleAndBadge(c.x, c.y, c.z, false);
  }
}

// ============================================================================
// 4. PULSING TRAIN WARNING BADGES (STALLED! / CRASHED!)
// ============================================================================

function renderTrainBadges(
  ctx: CanvasRenderingContext2D,
  badges: readonly TrainStatusBadge[],
  viewport: ViewportSize,
): void {
  for (let i = 0; i < badges.length; i++) {
    const b = badges[i]!;
    if (
      b.sx < -40 ||
      b.sx > viewport.width + 40 ||
      b.sy < -30 ||
      b.sy > viewport.height + 30
    ) {
      continue;
    }

    const scale = 1 + 0.04 * b.pulse;
    const isDanger = b.severity === 'danger';
    const bg = isDanger ? '#dc2626' : '#d97706';
    const border = isDanger ? '#fca5a5' : '#fde68a';

    ctx.save();
    ctx.translate(b.sx, b.sy);
    ctx.scale(scale, scale);

    // Subtle dark drop shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;

    drawRoundedPill(
      ctx,
      0,
      0,
      b.text,
      bg,
      border,
      '#ffffff',
      '800 11px -apple-system, BlinkMacSystemFont, sans-serif',
      8,
      3,
    );

    // Small downward caret pointing toward the stalled/crashed train
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-4, 9);
    ctx.lineTo(4, 9);
    ctx.lineTo(0, 14);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }
}

// ============================================================================
// MAIN OVERLAY RENDER PASS (PASS 3)
// ============================================================================

export function renderOverlays(
  ctx: CanvasRenderingContext2D,
  snapshot: RenderSnapshot,
  camera: CameraState,
  viewport: ViewportSize,
  wallTimeSec: number,
  units: 'imperial' | 'metric',
  trainBadges: readonly TrainStatusBadge[],
): void {
  if (snapshot.ghostPreview) {
    renderGhostPreview(
      ctx,
      snapshot.ghostPreview,
      snapshot.terrain,
      camera,
      viewport,
      wallTimeSec,
    );
  }

  if (snapshot.buildCursor) {
    renderBuildCursor(
      ctx,
      snapshot.buildCursor,
      snapshot.ghostPreview,
      snapshot.terrain,
      camera,
      viewport,
      wallTimeSec,
    );
  }

  if (camera.showHeightMarkers) {
    renderHeightMarkers(ctx, snapshot, camera, viewport, units);
  }

  if (trainBadges.length > 0) {
    renderTrainBadges(ctx, trainBadges, viewport);
  }
}
