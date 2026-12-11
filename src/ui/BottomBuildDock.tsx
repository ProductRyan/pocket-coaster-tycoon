import {
  CheckCircle2,
  Compass,
  Hammer,
  Link2,
  Plus,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { isPieceAllowedForCoaster } from '@engine/coasters';
import { formatCurrency } from '@engine/economy';
import {
  getTrackPieceSpec,
  getTrackPiecesByCategory,
} from '@engine/trackCatalog';
import type { TrackPieceCategory } from '@engine/types';
import { useGameStore } from '@store/useGameStore';
import { TrackPieceIcon } from './TrackPieceIcon';

const CATEGORY_TABS: readonly {
  id: TrackPieceCategory;
  label: string;
  short: string;
}[] = [
  { id: 'basic', label: 'Basic', short: 'Basic' },
  { id: 'slopes', label: 'Slopes', short: 'Slope' },
  { id: 'turns', label: 'Turns', short: 'Turn' },
  { id: 'bank', label: 'Bank', short: 'Bank' },
  { id: 'special', label: 'Special', short: 'Spec' },
];

export function BottomBuildDock() {
  const {
    hasSelectedCoaster,
    coasterId,
    coasterType,
    coasterStatus,
    coasterName,
    liveSpeedMph,
    liveVertG,
    liveLatG,
    liveLongG,
    isCircuitClosed,
    piecesLength,
    selectedPieceIndex,
    stationLengthTiles,
    cursorSlope,
    cursorBank,
    selectedPieceType,
    chainLift,
    brakeSpeedMph,
    hasGhost,
    ghostValid,
    ghostReason,
    ghostCostCents,
  } = useGameStore(
    useShallow((s) => {
      const ws = s.worldState;
      const selected =
        ws.coasters.find((c) => c.id === ws.selectedCoasterId) ?? null;
      const bs = ws.buildState;
      const cursor =
        selected && !selected.isCircuitClosed
          ? selected.pieces.length > 0
            ? selected.pieces[selected.pieces.length - 1].exit
            : bs.placementOrigin
          : null;
      const liveTrain = selected ? (selected.trains[0] ?? null) : null;
      return {
        hasSelectedCoaster: Boolean(selected),
        coasterId: selected?.id ?? null,
        coasterName: selected?.name ?? 'Coaster',
        liveSpeedMph: liveTrain ? Math.round(Math.abs(liveTrain.speedMs) * 2.23694) : 0,
        liveVertG: liveTrain ? liveTrain.vertG : 1.0,
        liveLatG: liveTrain ? liveTrain.latG : 0.0,
        liveLongG: liveTrain ? liveTrain.longG : 0.0,
        coasterType: selected?.type ?? null,
        coasterStatus: selected?.status ?? null,
        isCircuitClosed: Boolean(selected?.isCircuitClosed),
        piecesLength: selected?.pieces.length ?? 0,
        selectedPieceIndex: ws.selectedPieceIndex,
        stationLengthTiles: selected?.stationLengthTiles ?? 0,
        cursorSlope: cursor?.slope ?? null,
        cursorBank: cursor?.bank ?? null,
        selectedPieceType: bs.selectedPieceType,
        chainLift: bs.chainLift,
        brakeSpeedMph: bs.brakeSpeedMph,
        hasGhost: Boolean(bs.ghostPreview),
        ghostValid: Boolean(bs.ghostPreview?.valid),
        ghostReason: bs.ghostPreview?.reason ?? null,
        ghostCostCents: bs.ghostPreview?.costCents ?? 0,
      };
    }),
  );

  const activeCategory = useGameStore((s) => s.activeCategory);
  const inspectorOpen = useGameStore((s) => s.inspectorOpen);
  const autoCompleteConfirmPending = useGameStore(
    (s) => s.autoCompleteConfirmPending,
  );
  const autoCompleteError = useGameStore((s) => s.autoCompleteError);

  const setActiveCategory = useGameStore((s) => s.setActiveCategory);
  const setSelectedPieceType = useGameStore((s) => s.setSelectedPieceType);
  const setChainLift = useGameStore((s) => s.setChainLift);
  const setBrakeSpeedMph = useGameStore((s) => s.setBrakeSpeedMph);
  const placeSelectedPiece = useGameStore((s) => s.placeSelectedPiece);
  const undoLastPiece = useGameStore((s) => s.undoLastPiece);
  const demolishBackToPiece = useGameStore((s) => s.demolishBackToPiece);
  const demolishCoaster = useGameStore((s) => s.demolishCoaster);
  const handleAutoCompleteTap = useGameStore((s) => s.handleAutoCompleteTap);
  const rotateBuildOrigin = useGameStore((s) => s.rotateBuildOrigin);
  const setInspectorOpen = useGameStore((s) => s.setInspectorOpen);
  const setCoasterPickerOpen = useGameStore((s) => s.setCoasterPickerOpen);
  const setRideStatus = useGameStore((s) => s.setRideStatus);

  const isRideClosed = coasterStatus === 'closed';
  const canPlace = Boolean(
    hasSelectedCoaster && !isCircuitClosed && isRideClosed && ghostValid,
  );
  const canUndo = hasSelectedCoaster && piecesLength > 0;
  const canDeleteSection = hasSelectedCoaster;
  const canAutoComplete = Boolean(
    hasSelectedCoaster &&
      !isCircuitClosed &&
      isRideClosed &&
      stationLengthTiles >= 3,
  );
  const canRotateOrigin = Boolean(
    hasSelectedCoaster && piecesLength === 0 && isRideClosed,
  );
  const showBrakeSpeedControl = Boolean(
    hasSelectedCoaster &&
      !isCircuitClosed &&
      isRideClosed &&
      (selectedPieceType === 'brakes' || selectedPieceType === 'block_brakes'),
  );

  const orderedCategories: readonly TrackPieceCategory[] = [
    activeCategory,
    ...CATEGORY_TABS.map((t) => t.id).filter((id) => id !== activeCategory),
  ];

  const visiblePieces = orderedCategories.flatMap((cat) =>
    getTrackPiecesByCategory(cat).filter((spec) => {
      if (coasterType && !isPieceAllowedForCoaster(coasterType, spec.type)) {
        return false;
      }
      if (
        hasSelectedCoaster &&
        !isCircuitClosed &&
        cursorSlope !== null &&
        cursorBank !== null
      ) {
        if (spec.entrySlope !== cursorSlope || spec.entryBank !== cursorBank) {
          return false;
        }
        const stationBlocked =
          (stationLengthTiles < 3 && spec.type !== 'station') ||
          (piecesLength > stationLengthTiles && spec.type === 'station');
        if (stationBlocked) {
          return false;
        }
      }
      return true;
    }),
  );

  const selectedSpec = getTrackPieceSpec(selectedPieceType);
  const showSelectedLabel = Boolean(
    hasSelectedCoaster && !isCircuitClosed && isRideClosed,
  );

  const invalidReason =
    autoCompleteError ??
    (hasSelectedCoaster && !isCircuitClosed && hasGhost && !ghostValid && ghostReason
      ? ghostReason
      : null);

  if (hasSelectedCoaster && coasterStatus === 'testing') {
    return (
      <div
        data-testid="testing-telemetry-hud"
        className="pointer-events-auto mx-auto mb-[max(env(safe-area-inset-bottom),6px)] w-[calc(100%-16px)] max-w-md rounded-2xl border border-amber-400/60 bg-slate-900/95 px-3 py-2 shadow-2xl backdrop-blur"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
              <span className="truncate text-xs font-extrabold uppercase tracking-wide text-amber-300">
                Testing · {coasterName}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-3 text-xs font-bold tabular-nums text-slate-100">
              <span>
                <span className="text-slate-400">SPD </span>
                {liveSpeedMph} mph
              </span>
              <span>
                <span className="text-slate-400">V </span>
                {liveVertG.toFixed(2)}g
              </span>
              <span>
                <span className="text-slate-400">L </span>
                {liveLatG.toFixed(2)}g
              </span>
              <span>
                <span className="text-slate-400">A </span>
                {liveLongG.toFixed(2)}g
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="dock-inspector-btn"
              onClick={() => setInspectorOpen(true)}
              className="hit-target rounded-xl border border-slate-600 bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-200 active:scale-95"
            >
              Stats
            </button>
            <button
              type="button"
              data-testid="testing-hud-stop-btn"
              onClick={() => coasterId && setRideStatus(coasterId, 'closed')}
              className="hit-target rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white active:scale-95"
            >
              Stop
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none relative z-20 flex w-full flex-col">
      {/* Floating Reason / Brake Speed / Origin Direction / Selected Piece Chips */}
      {(invalidReason || canRotateOrigin || showBrakeSpeedControl || showSelectedLabel) && (
        <div className="pointer-events-none flex w-full flex-wrap items-center justify-center gap-1.5 px-2 pb-1">
          {showSelectedLabel && (
            <div
              data-testid="dock-selected-piece-label"
              className="pointer-events-auto rounded-full border border-slate-600/80 bg-slate-900/90 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 shadow"
            >
              {selectedSpec.label}
            </div>
          )}
          {canRotateOrigin && (
            <button
              type="button"
              onClick={() => rotateBuildOrigin(1)}
              aria-label="Rotate starting station direction"
              className="hit-target pointer-events-auto flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-full border border-sky-400/60 bg-slate-900/95 px-3 text-[11px] font-semibold text-sky-200 shadow active:scale-95"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Dir
            </button>
          )}
          {showBrakeSpeedControl && (
            <div
              role="group"
              aria-label="Brake target speed"
              className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-sky-400/60 bg-slate-900/95 px-1 text-[11px] font-semibold text-sky-100 shadow"
            >
              <button
                type="button"
                aria-label="Decrease brake target speed"
                disabled={brakeSpeedMph <= 4}
                onClick={() => setBrakeSpeedMph(Math.max(4, brakeSpeedMph - 2))}
                className="hit-target flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold text-sky-200 active:scale-95 disabled:opacity-35"
              >
                -
              </button>
              <span
                data-testid="dock-brake-speed"
                className="px-1 tabular-nums text-amber-200"
              >
                {brakeSpeedMph} mph
              </span>
              <button
                type="button"
                aria-label="Increase brake target speed"
                disabled={brakeSpeedMph >= 40}
                onClick={() => setBrakeSpeedMph(Math.min(40, brakeSpeedMph + 2))}
                className="hit-target flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold text-sky-200 active:scale-95 disabled:opacity-35"
              >
                +
              </button>
            </div>
          )}
          {invalidReason && (
            <div
              data-testid="dock-reason-chip"
              role="status"
              className="pointer-events-auto max-w-[92vw] truncate rounded-full border border-rose-400/70 bg-rose-950/95 px-3 py-1 text-[11px] font-semibold text-rose-100 shadow-md"
            >
              {invalidReason}
            </div>
          )}
        </div>
      )}

      {/* Main Thumb-Zone Bottom Build Dock */}
      <nav
        data-testid="bottom-build-dock"
        aria-label="Track Builder Dock"
        className="hud-bottom-dock pointer-events-auto safe-x flex w-full flex-col gap-0.5 border-t border-slate-700/80 bg-[#0d1b2a]/96 pt-1 short-landscape:flex-row short-landscape:items-center short-landscape:gap-1"
      >
        {/* Category Tabs */}
        <div
          className="flex shrink-0 items-center gap-1 short-landscape:gap-0.5"
          role="tablist"
          aria-label="Track Piece Categories"
        >
          {CATEGORY_TABS.map((tab) => {
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-testid={`cat-${tab.id}`}
                aria-label={tab.label}
                aria-selected={active}
                aria-pressed={active}
                onClick={() => setActiveCategory(tab.id)}
                className={`hit-target flex h-11 flex-1 min-w-[44px] items-center justify-center rounded-xl border px-1.5 text-[11px] font-bold active:scale-95 short-landscape:flex-none short-landscape:w-11 short-landscape:px-0.5 short-landscape:text-[10px] ${
                  active
                    ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                    : 'border-slate-700/80 bg-slate-800/85 text-slate-300'
                }`}
              >
                <span className="truncate short-landscape:hidden">{tab.label}</span>
                <span className="hidden truncate short-landscape:inline">{tab.short}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Track Piece Icon Strip */}
        <div
          className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto short-landscape:flex-1"
          role="group"
          aria-label="Track Pieces"
        >
          {visiblePieces.length === 0 ? (
            <div className="flex h-11 items-center px-2 text-[11px] font-medium text-slate-400">
              {hasSelectedCoaster && stationLengthTiles < 3
                ? `Place ${3 - stationLengthTiles} more station tile${3 - stationLengthTiles === 1 ? '' : 's'} first`
                : cursorBank !== 0 && cursorBank !== null
                  ? 'Return to flat bank first'
                  : cursorSlope !== 0 && cursorSlope !== null
                    ? 'Level out to flat slope first'
                    : 'No compatible pieces in this tab'}
            </div>
          ) : (
            visiblePieces.map((spec) => {
              const isSelected = selectedPieceType === spec.type;

              return (
                <button
                  key={spec.type}
                  type="button"
                  data-testid={`piece-${spec.type}`}
                  aria-label={spec.label}
                  title={spec.label}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedPieceType(spec.type)}
                  className={`hit-target flex h-11 w-11 min-w-[44px] shrink-0 items-center justify-center rounded-xl border active:scale-95 ${
                    isSelected
                      ? 'border-sky-400 bg-sky-500/30 text-white shadow-sm ring-1 ring-sky-400/50'
                      : 'border-slate-600/80 bg-slate-800/95 text-slate-100'
                  }`}
                >
                  <TrackPieceIcon type={spec.type} className="h-7 w-7" />
                </button>
              );
            })
          )}
        </div>

        {/* Primary Action Row */}
        <div className="flex shrink-0 items-center justify-between gap-1 short-landscape:justify-end short-landscape:gap-0.5">
          <button
            type="button"
            data-testid="dock-new-coaster-btn"
            aria-label="Coasters and Blueprints"
            onClick={() => setCoasterPickerOpen(true)}
            className="hit-target flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl border border-indigo-400/60 bg-indigo-950/90 px-1.5 text-[11px] font-bold text-indigo-200 active:scale-95 short-landscape:w-11 short-landscape:px-0"
          >
            <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline short-landscape:hidden">Coasters</span>
          </button>

          <button
            type="button"
            data-testid="dock-inspector-btn"
            aria-label="Coaster Inspector"
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen(!inspectorOpen)}
            className={`hit-target flex h-11 min-w-[44px] items-center justify-center rounded-xl border px-1.5 text-[11px] font-bold active:scale-95 short-landscape:w-11 short-landscape:px-0 ${
              inspectorOpen
                ? 'border-sky-400 bg-sky-500/30 text-sky-100'
                : 'border-slate-600/80 bg-slate-800/95 text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="dock-chain-toggle"
            aria-label="Toggle Chain Lift"
            aria-pressed={chainLift}
            disabled={!hasSelectedCoaster || isCircuitClosed}
            onClick={() => setChainLift(!chainLift)}
            className={`hit-target flex h-11 min-w-[44px] items-center justify-center rounded-xl border px-1.5 text-[11px] font-bold active:scale-95 disabled:opacity-40 short-landscape:w-11 short-landscape:px-0 ${
              chainLift
                ? 'border-amber-400 bg-amber-500/30 text-amber-200'
                : 'border-slate-600/80 bg-slate-800/95 text-slate-300'
            }`}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="dock-undo-btn"
            aria-label="Undo last track piece"
            disabled={!canUndo}
            onClick={() => undoLastPiece()}
            className="hit-target flex h-11 min-w-[44px] items-center justify-center rounded-xl border border-slate-600/80 bg-slate-800/90 px-1.5 text-slate-200 active:scale-95 disabled:opacity-35 short-landscape:w-11 short-landscape:px-0"
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="dock-demolish-btn"
            aria-label={
              selectedPieceIndex !== null && selectedPieceIndex < piecesLength
                ? `Delete from section #${selectedPieceIndex + 1}`
                : piecesLength > 0
                  ? 'Delete current track section'
                  : 'Remove empty coaster'
            }
            title={
              selectedPieceIndex !== null && selectedPieceIndex < piecesLength
                ? `Delete from section #${selectedPieceIndex + 1}`
                : piecesLength > 0
                  ? 'Delete current track section'
                  : 'Remove empty coaster'
            }
            disabled={!canDeleteSection}
            onClick={() => {
              if (
                selectedPieceIndex !== null &&
                selectedPieceIndex >= 0 &&
                selectedPieceIndex < piecesLength
              ) {
                demolishBackToPiece(selectedPieceIndex);
              } else if (piecesLength > 0) {
                undoLastPiece();
              } else {
                demolishCoaster();
              }
            }}
            className="hit-target flex h-11 min-w-[44px] items-center justify-center rounded-xl border border-rose-500/60 bg-rose-950/75 px-1.5 text-rose-200 active:scale-95 disabled:opacity-35 short-landscape:w-11 short-landscape:px-0"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="dock-autocomplete-btn"
            aria-label={
              autoCompleteConfirmPending
                ? 'Confirm Auto-Complete Circuit'
                : 'Preview Auto-Complete Circuit'
            }
            disabled={!canAutoComplete}
            onClick={() => handleAutoCompleteTap()}
            className={`hit-target flex h-11 min-w-[44px] items-center justify-center rounded-xl border font-bold active:scale-95 disabled:opacity-35 ${
              autoCompleteConfirmPending
                ? 'flex-col gap-0.5 border-emerald-400 bg-emerald-600 px-1 text-[9px] leading-none text-white'
                : 'gap-1 border-teal-400/70 bg-teal-950/80 px-1.5 text-[10px] text-teal-200 short-landscape:w-11 short-landscape:px-0'
            }`}
          >
            {autoCompleteConfirmPending ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="leading-none">Confirm</span>
              </>
            ) : (
              <Wand2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            data-testid="dock-place-btn"
            aria-label="Place selected track piece"
            disabled={!canPlace}
            onClick={() => placeSelectedPiece()}
            className="hit-target flex h-11 min-w-[54px] items-center justify-center gap-1 rounded-xl border border-emerald-400/80 bg-emerald-600 px-2 text-xs font-extrabold text-white shadow active:scale-95 disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500 short-landscape:min-w-[44px] short-landscape:px-1.5"
          >
            {canPlace && hasGhost && ghostCostCents > 0 ? (
              <div className="flex flex-col items-center leading-none">
                <span className="flex items-center gap-0.5 text-[11px]">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="short-landscape:hidden">Build</span>
                </span>
                <span className="text-[9px] font-semibold text-emerald-100 short-landscape:hidden">
                  {formatCurrency(ghostCostCents, true)}
                </span>
              </div>
            ) : (
              <>
                {hasSelectedCoaster ? (
                  <Hammer className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span className="text-[11px] short-landscape:hidden">Build</span>
              </>
            )}
          </button>
        </div>
      </nav>
    </div>
  );
}
