import { memo, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Palette,
  RefreshCw,
  Scissors,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { TrackPieceIcon } from './TrackPieceIcon';
import { useShallow } from 'zustand/react/shallow';
import { getCoasterConfig, WORLD_SCALE } from '@engine/coasters';
import {
  calculateRefurbishCostCents,
  formatCurrency,
  getRideAgePhase,
  TICKET_MAX_CENTS,
  TICKET_MIN_CENTS,
} from '@engine/economy';
import { getTrackPieceSpec } from '@engine/trackCatalog';
import type { LoadRule, RideStatus } from '@engine/types';
import {
  getSafeMaxTrainsForCoaster,
  useGameStore,
} from '@store/useGameStore';

const COLOR_PALETTE_PRESETS = [
  { label: 'Classic Red', trackPrimary: '#ef4444', trackSpine: '#991b1b', train: '#38bdf8' },
  { label: 'Timber Oak', trackPrimary: '#c67d3b', trackSpine: '#8c4e1c', train: '#d93829' },
  { label: 'Cobalt Blue', trackPrimary: '#2563eb', trackSpine: '#1e3a8a', train: '#facc15' },
  { label: 'Teal Hyper', trackPrimary: '#0d9488', trackSpine: '#115e59', train: '#f97316' },
  { label: 'Violet Inv', trackPrimary: '#7c3aed', trackSpine: '#4c1d95', train: '#10b981' },
  { label: 'Gold Rush', trackPrimary: '#eab308', trackSpine: '#854d0e', train: '#e11d48' },
] as const;

const LOAD_RULES: readonly { value: LoadRule; label: string }[] = [
  { value: 'any', label: 'Any Load' },
  { value: 'quarter', label: '1/4 Load' },
  { value: 'half', label: '1/2 Load' },
  { value: 'three_quarters', label: '3/4 Load' },
  { value: 'full', label: 'Full Load' },
];

const INSPECTION_INTERVALS: readonly { value: 10 | 20 | 30 | 45 | 60 | 0; label: string }[] = [
  { value: 10, label: '10m' },
  { value: 20, label: '20m' },
  { value: 30, label: '30m' },
  { value: 45, label: '45m' },
  { value: 60, label: '60m' },
  { value: 0, label: 'Never' },
];

export function CoasterInspectorDrawer() {
  const inspectorOpen = useGameStore((s) => s.inspectorOpen);
  if (!inspectorOpen) {
    return null;
  }
  return <CoasterInspectorDrawerContent />;
}

const CoasterLiveTelemetry = memo(function CoasterLiveTelemetry({
  coasterId,
}: {
  coasterId: string;
}) {
  const { speedFormatted, vertGText, latGText, longGText } = useGameStore(
    useShallow((s) => {
      const coaster = s.worldState.coasters.find((c) => c.id === coasterId);
      const units = s.profile.settings.preferredUnits;
      const liveTrain = coaster
        ? (coaster.trains.find(
            (t) =>
              t.status === 'travelling' ||
              t.status === 'departing' ||
              t.status === 'arriving' ||
              t.status === 'flying_off',
          ) ??
            coaster.trains[0] ??
            null)
        : null;
      const speedMs = liveTrain ? Math.abs(liveTrain.speedMs) : 0;
      const speedStr =
        units === 'metric'
          ? `${(speedMs * 3.6).toFixed(1)} km/h`
          : `${(speedMs / WORLD_SCALE.MPH_TO_MS).toFixed(1)} mph`;
      const vertG = liveTrain ? liveTrain.vertG : 1.0;
      const latG = liveTrain ? liveTrain.latG : 0.0;
      const longG = liveTrain ? liveTrain.longG : 0.0;
      return {
        speedFormatted: speedStr,
        vertGText: `${vertG.toFixed(2)} g`,
        latGText: `${latG.toFixed(2)} g`,
        longGText: `${longG.toFixed(2)} g`,
      };
    }),
  );

  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-2">
        <div className="text-[10px] uppercase text-slate-400">Live Speed</div>
        <div
          data-testid="inspector-speed"
          className="text-sm font-bold tabular-nums text-sky-300"
        >
          {speedFormatted}
        </div>
      </div>
      <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-2">
        <div className="text-[10px] uppercase text-slate-400">Vertical G</div>
        <div
          data-testid="inspector-vert-g"
          className="text-sm font-bold tabular-nums text-emerald-300"
        >
          {vertGText}
        </div>
      </div>
      <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-2">
        <div className="text-[10px] uppercase text-slate-400">Lateral G</div>
        <div
          data-testid="inspector-lat-g"
          className="text-sm font-bold tabular-nums text-amber-300"
        >
          {latGText}
        </div>
      </div>
      <div className="rounded-xl border border-slate-700/70 bg-slate-900/70 p-2">
        <div className="text-[10px] uppercase text-slate-400">Long. G</div>
        <div
          data-testid="inspector-long-g"
          className="text-sm font-bold tabular-nums text-violet-300"
        >
          {longGText}
        </div>
      </div>
    </div>
  );
});

const CoasterGuestThoughts = memo(function CoasterGuestThoughts({
  coasterId,
}: {
  coasterId: string;
}) {
  const thoughtsKey = useGameStore((s) => {
    const c = s.worldState.coasters.find((x) => x.id === coasterId);
    if (!c || c.economy.thoughts.length === 0) return '';
    return c.economy.thoughts
      .map((t) => `${t.type}\u001f${t.count}\u001f${t.message}`)
      .join('\u001e');
  });

  const thoughts = useMemo(() => {
    if (!thoughtsKey) return [];
    return thoughtsKey.split('\u001e').map((row) => {
      const [type, countStr, message] = row.split('\u001f');
      return {
        type: type ?? '',
        count: Number(countStr ?? '1'),
        message: message ?? '',
      };
    });
  }, [thoughtsKey]);

  return (
    <div className="rounded-xl border border-slate-700/70 bg-slate-900/60 p-2.5">
      <div className="mb-1.5 text-xs font-bold text-slate-200">Guest Thoughts</div>
      <ul
        data-testid="guest-thoughts-list"
        className="space-y-1 text-xs text-slate-300"
      >
        {thoughts.length === 0 ? (
          <li className="text-slate-500">No guest thoughts recorded yet.</li>
        ) : (
          thoughts.map((t) => (
            <li
              key={t.type}
              className="flex items-center justify-between gap-2 rounded-lg bg-slate-800/60 px-2 py-1"
            >
              <span>&ldquo;{t.message}&rdquo;</span>
              {t.count > 1 && (
                <span className="shrink-0 rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                  ×{t.count}
                </span>
              )}
            </li>
          ))
        )}
      </ul>
    </div>
  );
});

function CoasterInspectorDrawerContent() {
  const inspectorOpen = useGameStore((s) => s.inspectorOpen);
  const showGForceOverlay = useGameStore((s) => s.cameraState.showGForceOverlay);

  const snap = useGameStore(
    useShallow((s) => {
      const ws = s.worldState;
      const coaster =
        ws.coasters.find((c) => c.id === ws.selectedCoasterId) ?? null;
      if (!coaster) {
        return { hasCoaster: false as const };
      }
      const op = coaster.operatingConfig;
      const econ = coaster.economy;
      const hasFlyingOff = coaster.trains.some((t) => t.status === 'flying_off');
      const refurbishCost = calculateRefurbishCostCents(econ.totalBuildCostCents);
      const canRefurbish =
        coaster.pieces.length > 0 &&
        (ws.finance.infiniteMoney || ws.finance.cashCents >= refurbishCost);
      return {
        hasCoaster: true as const,
        coasterId: coaster.id,
        coasterName: coaster.name,
        coasterType: coaster.type,
        coasterStatus: coaster.status,
        trackPrimaryColor: coaster.colors.trackPrimary,
        piecesLength: coaster.pieces.length,
        totalLengthM: coaster.totalLengthM,
        isCircuitClosed: coaster.isCircuitClosed,
        stationLengthTiles: coaster.stationLengthTiles,
        crashed: coaster.crashed,
        crashReason: coaster.crashReason,
        stalled: coaster.stalled,
        hasFlyingOff,
        ratings: coaster.ratings,
        ticketPriceCents: econ.ticketPriceCents,
        rideValueCents: econ.rideValueCents,
        ageMonths: econ.ageMonths,
        profitPerHourCents: econ.profitPerHourCents,
        throughputPerHour: econ.throughputPerHour,
        queueLen: econ.queueGuestIds.length,
        maxQueueCapacity: econ.maxQueueCapacity,
        reliabilityPct: Math.round(econ.reliabilityPct),
        breakdown: econ.breakdown,
        breakdownRepairTimerSecCeil:
          econ.breakdown !== 'none' ? Math.ceil(econ.breakdownRepairTimerSec) : 0,
        inspectionIntervalMin: econ.inspectionIntervalMin,
        refurbishCost,
        canRefurbish,
        maxSafeTrains: getSafeMaxTrainsForCoaster(coaster),
        opMode: op.mode,
        numTrains: op.numTrains,
        numCarsPerTrain: op.numCarsPerTrain,
        liftSpeedMph: op.liftSpeedMph,
        useCableLift: op.useCableLift,
        loadRule: op.loadRule,
      };
    }),
  );

  const setInspectorOpen = useGameStore((s) => s.setInspectorOpen);
  const setRideStatus = useGameStore((s) => s.setRideStatus);
  const resetCoasterCrashOrStall = useGameStore((s) => s.resetCoasterCrashOrStall);
  const stepTicketPrice = useGameStore((s) => s.stepTicketPrice);
  const setOperatingConfig = useGameStore((s) => s.setOperatingConfig);
  const setCoasterColors = useGameStore((s) => s.setCoasterColors);
  const renameCoaster = useGameStore((s) => s.renameCoaster);
  const setInspectionInterval = useGameStore((s) => s.setInspectionInterval);
  const callMechanic = useGameStore((s) => s.callMechanic);
  const refurbishCoaster = useGameStore((s) => s.refurbishCoaster);
  const demolishCoaster = useGameStore((s) => s.demolishCoaster);
  const toggleGForceOverlay = useGameStore((s) => s.toggleGForceOverlay);
  const setCoasterPickerOpen = useGameStore((s) => s.setCoasterPickerOpen);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmDemolish, setConfirmDemolish] = useState(false);

  useEffect(() => {
    setConfirmDemolish(false);
  }, [snap?.coasterId]);

  useEffect(() => {
    if (!inspectorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectorOpen, setInspectorOpen]);

  if (!snap.hasCoaster) {
    return (
      <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-center">
        <div
          data-testid="inspector-drawer"
          role="dialog"
          aria-label="Coaster Inspector"
          className="scroll-sheet safe-bottom pointer-events-auto w-full max-w-xl max-h-[70dvh] overflow-y-auto rounded-t-2xl border-t border-slate-600/80 bg-[#0f2133] p-4 text-slate-100 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-amber-300">Coaster Inspector</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setInspectorOpen(false)}
              className="hit-target flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <p className="mb-4 text-sm text-slate-300">
            No coaster selected yet. Create a new coaster or load a starter blueprint.
          </p>
          <button
            type="button"
            onClick={() => {
              setInspectorOpen(false);
              setCoasterPickerOpen(true);
            }}
            className="hit-target w-full rounded-xl bg-indigo-600 py-3 text-sm font-bold text-white"
          >
            Open Coaster Picker
          </button>
        </div>
      </div>
    );
  }

  const cfg = getCoasterConfig(snap.coasterType);
  const ratings = snap.ratings;

  const needsCrashReset = snap.crashed || snap.stalled || snap.hasFlyingOff;

  const canTest =
    snap.piecesLength > 0 && !snap.crashed && !snap.hasFlyingOff;
  const canOpen =
    snap.isCircuitClosed &&
    !snap.crashed &&
    !snap.stalled &&
    !snap.hasFlyingOff;

  const maxSafeTrains = snap.maxSafeTrains;
  const maxCarsForStation = Math.max(
    cfg.minCarsPerTrain,
    Math.min(
      cfg.maxCarsPerTrain,
      Math.floor(Math.max(0, snap.stationLengthTiles * 3.0 - 0.5) / 2.65) + 1,
    ),
  );
  const liftMinMph = snap.useCableLift
    ? (cfg.cableLiftSpeedMinMph ?? cfg.liftSpeedMinMph)
    : cfg.liftSpeedMinMph;
  const liftMaxMph = snap.useCableLift
    ? (cfg.cableLiftSpeedMaxMph ?? cfg.liftSpeedMaxMph)
    : cfg.liftSpeedMaxMph;

  const agePhase = getRideAgePhase(snap.ageMonths);
  const refurbishCost = snap.refurbishCost;
  const canRefurbish = snap.canRefurbish;

  const profitHr = snap.profitPerHourCents;
  const profitPrefix = profitHr > 0 ? '+' : '';

  const handleSaveName = () => {
    if (nameDraft.trim()) {
      renameCoaster(snap.coasterId, nameDraft.trim());
    }
    setEditingName(false);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-center">
      <section
        data-testid="inspector-drawer"
        role="dialog"
        aria-label="Coaster Inspector"
        className="scroll-sheet safe-bottom pointer-events-auto w-full max-w-2xl max-h-[70dvh] overflow-y-auto rounded-t-2xl border-t border-slate-600/80 bg-[#0f2133] p-3.5 text-slate-100 shadow-2xl short-landscape:max-h-[76dvh]"
      >
        {/* Header */}
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-700/70 pb-2">
          <div className="min-w-0 flex-1">
            {editingName ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={nameDraft}
                  maxLength={48}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveName();
                  }}
                  aria-label="Coaster name"
                  className="w-full rounded-lg border border-sky-400 bg-slate-900 px-2 py-1 text-sm font-bold text-white"
                />
                <button
                  type="button"
                  onClick={handleSaveName}
                  aria-label="Save coaster name"
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-600 text-white"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setNameDraft(snap.coasterName);
                  setEditingName(true);
                }}
                className="flex items-center gap-2 text-left"
              >
                <span
                  className="inline-block h-3 w-3 shrink-0 rounded-full ring-1 ring-white/40"
                  style={{ backgroundColor: snap.trackPrimaryColor }}
                  aria-hidden="true"
                />
                <span className="truncate text-base font-extrabold text-white">
                  {snap.coasterName}
                </span>
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  {cfg.shortName}
                </span>
              </button>
            )}
            <div className="mt-0.5 text-[11px] text-slate-400">
              {snap.piecesLength} pcs · {snap.totalLengthM.toFixed(0)}m ·{' '}
              {snap.isCircuitClosed ? 'Circuit Closed' : 'Circuit Incomplete'}
            </div>
          </div>

          <button
            type="button"
            aria-label="Close"
            onClick={() => setInspectorOpen(false)}
            className="hit-target flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Ride Status Switcher */}
        <div
          className="mb-3 grid grid-cols-3 gap-2"
          role="group"
          aria-label="Ride Operating Status"
        >
          {(['closed', 'testing', 'open'] as readonly RideStatus[]).map((status) => {
            const active = snap.coasterStatus === status;
            const disabled =
              (status === 'testing' && !canTest) ||
              (status === 'open' && !canOpen);
            return (
              <button
                key={status}
                type="button"
                data-testid={`status-${status}`}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => setRideStatus(snap.coasterId, status)}
                className={`hit-target flex h-11 items-center justify-center rounded-xl border text-xs font-extrabold uppercase tracking-wide transition active:scale-95 disabled:opacity-35 ${
                  active
                    ? status === 'open'
                      ? 'border-emerald-400 bg-emerald-600/35 text-emerald-100'
                      : status === 'testing'
                        ? 'border-amber-400 bg-amber-500/35 text-amber-100'
                        : 'border-rose-400 bg-rose-600/35 text-rose-100'
                    : 'border-slate-700 bg-slate-800/80 text-slate-300'
                }`}
              >
                {status === 'closed' ? 'Closed' : status === 'testing' ? 'Test' : 'Open'}
              </button>
            );
          })}
        </div>

        {/* Crash / Stall Alert & Reset Control (Strictly hidden when healthy!) */}
        {needsCrashReset && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400 bg-rose-950/90 p-2.5 text-xs text-rose-100"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
              <span className="font-semibold">
                {snap.crashed || snap.hasFlyingOff
                  ? snap.crashReason
                    ? /^crash/i.test(snap.crashReason)
                      ? snap.crashReason
                      : `Crash: ${snap.crashReason}`
                    : 'Crash: Train derailed!'
                  : 'Train stalled / valleyed on track!'}
              </span>
            </div>
            <button
              type="button"
              data-testid="crash-reset-btn"
              onClick={() => resetCoasterCrashOrStall(snap.coasterId)}
              className="hit-target rounded-xl bg-rose-600 px-3 py-2 text-xs font-extrabold text-white shadow active:scale-95"
            >
              Reset Coaster
            </button>
          </div>
        )}

        {/* Active Breakdown Alert */}
        {snap.breakdown !== 'none' && !needsCrashReset && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-amber-400/70 bg-amber-950/70 p-2 text-xs text-amber-100">
            <span className="font-semibold">
              Breakdown: {snap.breakdown.replace(/_/g, ' ')} (
              {snap.breakdownRepairTimerSecCeil}s)
            </span>
            <button
              type="button"
              onClick={() => callMechanic(snap.coasterId)}
              className="hit-target flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Mechanic
            </button>
          </div>
        )}

        {/* Live Telemetry (isolated 200ms subscription) */}
        <CoasterLiveTelemetry coasterId={snap.coasterId} />

        {/* E / I / N Rating Cards */}
        <div className="mb-3 grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-emerald-700/50 bg-emerald-950/35 p-2 text-center">
            <div className="text-[10px] font-semibold uppercase text-emerald-300">
              Excitement
            </div>
            <div
              data-testid="rating-excitement"
              className="mt-0.5 text-xs font-extrabold tabular-nums text-white"
            >
              {ratings
                ? `${ratings.excitement.toFixed(2)} (${ratings.excitementBand})`
                : '--'}
            </div>
          </div>
          <div className="rounded-xl border border-amber-700/50 bg-amber-950/35 p-2 text-center">
            <div className="text-[10px] font-semibold uppercase text-amber-300">
              Intensity
            </div>
            <div
              data-testid="rating-intensity"
              className="mt-0.5 text-xs font-extrabold tabular-nums text-white"
            >
              {ratings
                ? `${ratings.intensity.toFixed(2)} (${ratings.intensityBand})`
                : '--'}
            </div>
          </div>
          <div className="rounded-xl border border-purple-700/50 bg-purple-950/35 p-2 text-center">
            <div className="text-[10px] font-semibold uppercase text-purple-300">
              Nausea
            </div>
            <div
              data-testid="rating-nausea"
              className="mt-0.5 text-xs font-extrabold tabular-nums text-white"
            >
              {ratings ? `${ratings.nausea.toFixed(2)} (${ratings.nauseaBand})` : '--'}
            </div>
          </div>
        </div>

        {ratings && (ratings.unmetRequirements.length > 0 || ratings.penalties.length > 0) && (
          <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] text-amber-200">
            {ratings.unmetRequirements.map((r) => (
              <div key={r}>Requirement unmet: {r}</div>
            ))}
            {ratings.penalties.map((p) => (
              <div key={p}>Penalty: {p}</div>
            ))}
          </div>
        )}

        {/* Economy, Ticket Pricing, Ride Value & Refurbish */}
        <div className="mb-3 rounded-xl border border-slate-700/70 bg-slate-900/60 p-2.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] uppercase text-slate-400">Ticket Price</div>
              <div
                data-testid="ticket-price-value"
                className="text-base font-extrabold tabular-nums text-emerald-300"
              >
                {formatCurrency(snap.ticketPriceCents, false)}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="ticket-price-dec"
                aria-label="Decrease ticket price by $0.50"
                disabled={snap.ticketPriceCents <= TICKET_MIN_CENTS}
                onClick={() => stepTicketPrice(snap.coasterId, -1)}
                className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 text-base font-bold text-white active:scale-95 disabled:opacity-35"
              >
                -
              </button>
              <button
                type="button"
                data-testid="ticket-price-inc"
                aria-label="Increase ticket price by $0.50"
                disabled={snap.ticketPriceCents >= TICKET_MAX_CENTS}
                onClick={() => stepTicketPrice(snap.coasterId, 1)}
                className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 text-base font-bold text-white active:scale-95 disabled:opacity-35"
              >
                +
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div className="rounded-lg bg-slate-800/70 p-1.5">
              <div className="text-[10px] text-slate-400">Ride Value</div>
              <div
                data-testid="ride-value"
                className="font-bold tabular-nums text-slate-100"
              >
                {snap.rideValueCents !== null
                  ? formatCurrency(snap.rideValueCents, false)
                  : '--'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/70 p-1.5">
              <div className="text-[10px] text-slate-400">Ride Age</div>
              <div data-testid="ride-age" className="font-bold text-slate-100">
                {snap.ageMonths} mo ({agePhase.label})
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/70 p-1.5">
              <div className="text-[10px] text-slate-400">Profit/hr</div>
              <div
                data-testid="ride-profit-hr"
                className={`font-bold tabular-nums ${
                  profitHr >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {profitPrefix}
                {formatCurrency(profitHr, false)}/hr
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/70 p-1.5">
              <div className="text-[10px] text-slate-400">Throughput</div>
              <div
                data-testid="ride-throughput"
                className="font-bold tabular-nums text-sky-300"
              >
                {snap.throughputPerHour}/hr
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-300">
              Queue: <span className="font-bold">{snap.queueLen}</span>/
              {snap.maxQueueCapacity} · Reliability:{' '}
              <span className="font-bold">{snap.reliabilityPct}%</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => callMechanic(snap.coasterId)}
                className="hit-target flex items-center gap-1 rounded-xl border border-slate-600 bg-slate-800 px-2.5 py-2 text-xs font-semibold text-slate-200 active:scale-95"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                Inspect
              </button>
              <button
                type="button"
                data-testid="refurbish-btn"
                disabled={!canRefurbish}
                onClick={() => refurbishCoaster(snap.coasterId)}
                className="hit-target flex items-center gap-1 rounded-xl border border-sky-500/60 bg-sky-950/70 px-2.5 py-2 text-xs font-bold text-sky-200 active:scale-95 disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refurbish ({formatCurrency(refurbishCost, true)})
              </button>
            </div>
          </div>
        </div>

        {/* Operations: Trains, Cars, Block Mode, Lift Speed, Load Rule */}
        <div className="mb-3 rounded-xl border border-slate-700/70 bg-slate-900/60 p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-200">
              Train &amp; Block Operations
            </span>
            <button
              type="button"
              data-testid="block-mode-toggle"
              aria-pressed={snap.opMode === 'block_sectioned'}
              disabled={snap.coasterStatus !== 'closed'}
              onClick={() =>
                setOperatingConfig(snap.coasterId, {
                  mode:
                    snap.opMode === 'block_sectioned'
                      ? 'continuous'
                      : 'block_sectioned',
                })
              }
              className={`hit-target rounded-xl border px-3 py-1.5 text-xs font-bold active:scale-95 disabled:opacity-40 ${
                snap.opMode === 'block_sectioned'
                  ? 'border-emerald-400 bg-emerald-600/35 text-emerald-100'
                  : 'border-slate-600 bg-slate-800 text-slate-300'
              }`}
            >
              Block Mode: {snap.opMode === 'block_sectioned' ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {/* Trains Stepper */}
            <div className="flex items-center justify-between rounded-lg bg-slate-800/70 px-2.5 py-1.5">
              <div>
                <div className="text-[10px] text-slate-400">
                  Trains (max {maxSafeTrains})
                </div>
                <div className="text-sm font-bold tabular-nums text-white">
                  {snap.numTrains}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="trains-dec"
                  aria-label="Decrease train count"
                  disabled={snap.coasterStatus !== 'closed' || snap.numTrains <= 1}
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, { numTrains: snap.numTrains - 1 })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  -
                </button>
                <button
                  type="button"
                  data-testid="trains-inc"
                  aria-label="Increase train count"
                  disabled={
                    snap.coasterStatus !== 'closed' || snap.numTrains >= maxSafeTrains
                  }
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, { numTrains: snap.numTrains + 1 })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  +
                </button>
              </div>
            </div>

            {/* Cars per Train Stepper */}
            <div className="flex items-center justify-between rounded-lg bg-slate-800/70 px-2.5 py-1.5">
              <div>
                <div className="text-[10px] text-slate-400">
                  Cars/Train ({cfg.minCarsPerTrain}–{maxCarsForStation})
                </div>
                <div className="text-sm font-bold tabular-nums text-white">
                  {snap.numCarsPerTrain}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease cars per train"
                  disabled={
                    snap.coasterStatus !== 'closed' ||
                    snap.numCarsPerTrain <= cfg.minCarsPerTrain
                  }
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, {
                      numCarsPerTrain: snap.numCarsPerTrain - 1,
                    })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  -
                </button>
                <button
                  type="button"
                  aria-label="Increase cars per train"
                  disabled={
                    snap.coasterStatus !== 'closed' ||
                    snap.numCarsPerTrain >= maxCarsForStation
                  }
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, {
                      numCarsPerTrain: snap.numCarsPerTrain + 1,
                    })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  +
                </button>
              </div>
            </div>

            {/* Lift Speed Stepper */}
            <div className="flex items-center justify-between rounded-lg bg-slate-800/70 px-2.5 py-1.5">
              <div>
                <div className="text-[10px] text-slate-400">Lift Speed</div>
                <div className="text-sm font-bold tabular-nums text-white">
                  {snap.liftSpeedMph} mph
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease lift speed"
                  disabled={snap.liftSpeedMph <= liftMinMph}
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, {
                      liftSpeedMph: snap.liftSpeedMph - 1,
                    })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  -
                </button>
                <button
                  type="button"
                  aria-label="Increase lift speed"
                  disabled={snap.liftSpeedMph >= liftMaxMph}
                  onClick={() =>
                    setOperatingConfig(snap.coasterId, {
                      liftSpeedMph: snap.liftSpeedMph + 1,
                    })
                  }
                  className="hit-target flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-base font-bold text-white disabled:opacity-35"
                >
                  +
                </button>
              </div>
            </div>

            {/* Dispatch Load Rule & Inspection */}
            <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800/70 px-2.5 py-1.5">
              <label className="flex flex-1 flex-col text-[10px] text-slate-400">
                Load Rule
                <select
                  value={snap.loadRule}
                  onChange={(e) =>
                    setOperatingConfig(snap.coasterId, {
                      loadRule: e.target.value as LoadRule,
                    })
                  }
                  className="hit-target mt-0.5 min-h-[44px] w-full rounded-lg bg-slate-900 px-2 py-2 text-xs font-semibold text-white"
                >
                  {LOAD_RULES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-1 flex-col text-[10px] text-slate-400">
                Inspection
                <select
                  value={snap.inspectionIntervalMin}
                  onChange={(e) =>
                    setInspectionInterval(
                      snap.coasterId,
                      Number(e.target.value) as 10 | 20 | 30 | 45 | 60 | 0,
                    )
                  }
                  className="hit-target mt-0.5 min-h-[44px] w-full rounded-lg bg-slate-900 px-2 py-2 text-xs font-semibold text-white"
                >
                  {INSPECTION_INTERVALS.map((iv) => (
                    <option key={iv.value} value={iv.value}>
                      {iv.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {cfg.hasCableLift && (
              <button
                type="button"
                aria-pressed={snap.useCableLift}
                onClick={() =>
                  setOperatingConfig(snap.coasterId, {
                    useCableLift: !snap.useCableLift,
                  })
                }
                className={`hit-target rounded-xl border px-3 py-1.5 text-xs font-bold ${
                  snap.useCableLift
                    ? 'border-teal-400 bg-teal-600/35 text-teal-100'
                    : 'border-slate-600 bg-slate-800 text-slate-300'
                }`}
              >
                Cable Lift: {snap.useCableLift ? 'ON' : 'OFF'}
              </button>
            )}

            <button
              type="button"
              aria-pressed={showGForceOverlay}
              onClick={toggleGForceOverlay}
              className={`hit-target rounded-xl border px-3 py-1.5 text-xs font-bold ${
                showGForceOverlay
                  ? 'border-amber-400 bg-amber-500/30 text-amber-100'
                  : 'border-slate-600 bg-slate-800 text-slate-300'
              }`}
            >
              G-Force Overlay: {showGForceOverlay ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Edit Starting From Any Track Section (UX-08) */}
        <CoasterSectionEditor coasterId={snap.coasterId} />

        {/* Color Customizer */}
        <div className="mb-3 rounded-xl border border-slate-700/70 bg-slate-900/60 p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <Palette className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            Track &amp; Train Colors
          </div>
          <div className="flex flex-wrap gap-2">
            {COLOR_PALETTE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-label={`Apply ${preset.label} color theme`}
                onClick={() =>
                  setCoasterColors(snap.coasterId, {
                    trackPrimary: preset.trackPrimary,
                    trackSpine: preset.trackSpine,
                    train: preset.train,
                  })
                }
                className="hit-target flex h-11 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 text-[11px] font-medium text-slate-200 active:scale-95"
              >
                <span
                  className="inline-block h-3.5 w-3.5 rounded-full border border-white/40"
                  style={{ backgroundColor: preset.trackPrimary }}
                  aria-hidden="true"
                />
                <span>{preset.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Guest Thoughts */}
        <CoasterGuestThoughts coasterId={snap.coasterId} />

        {/* Demolish Entire Coaster (2-tap safety confirm) */}
        <div className="mt-3 border-t border-slate-800 pt-3">
          {confirmDemolish ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="inspector-demolish-coaster-btn"
                onClick={() => {
                  demolishCoaster(snap.coasterId);
                  setConfirmDemolish(false);
                }}
                className="hit-target flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-400 bg-rose-600 px-3 text-xs font-extrabold text-white active:scale-95"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Confirm Demolish Entire Coaster
              </button>
              <button
                type="button"
                onClick={() => setConfirmDemolish(false)}
                className="hit-target flex h-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 px-3 text-xs font-bold text-slate-200 active:scale-95"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="inspector-demolish-coaster-btn"
              onClick={() => setConfirmDemolish(true)}
              className="hit-target flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-950/50 px-3 text-xs font-bold text-rose-200 active:scale-95"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Demolish Entire Coaster
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

const CoasterSectionEditor = memo(function CoasterSectionEditor({
  coasterId,
}: {
  coasterId: string;
}) {
  const { pieces, selectedIdx } = useGameStore(
    useShallow((s) => {
      const c = s.worldState.coasters.find((item) => item.id === coasterId);
      return {
        pieces: c?.pieces ?? [],
        selectedIdx: s.worldState.selectedPieceIndex,
      };
    }),
  );
  const selectTrackPiece = useGameStore((s) => s.selectTrackPiece);
  const editFromTrackSection = useGameStore((s) => s.editFromTrackSection);
  const deleteSinglePiece = useGameStore((s) => s.deleteSinglePiece);

  if (pieces.length === 0) {
    return null;
  }

  const activeIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < pieces.length
      ? selectedIdx
      : pieces.length - 1;
  const activePiece = pieces[activeIdx];
  const spec = getTrackPieceSpec(activePiece.type);

  return (
    <div
      data-testid="inspector-section-editor"
      className="mb-3 rounded-xl border border-sky-500/40 bg-sky-950/30 p-2.5 text-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-bold text-sky-200">
            Section #{activeIdx + 1} of {pieces.length}: {spec.label}
          </div>
          <div className="text-[11px] text-slate-400">
            Height {activePiece.entry.z} wz ·{' '}
            {activePiece.chainLift ? 'Chain Lift' : 'Unpowered'}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Previous track section"
            disabled={activeIdx <= 0}
            onClick={() => selectTrackPiece(coasterId, activeIdx - 1)}
            className="hit-target flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 active:scale-95 disabled:opacity-35"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next track section"
            disabled={activeIdx >= pieces.length - 1}
            onClick={() => selectTrackPiece(coasterId, activeIdx + 1)}
            className="hit-target flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 active:scale-95 disabled:opacity-35"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Section Strip */}
      <div
        data-testid="inspector-section-strip"
        className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto pb-0.5"
      >
        {pieces.map((p, idx) => {
          const isCurrent = idx === activeIdx;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => selectTrackPiece(coasterId, idx)}
              aria-label={`Select section ${idx + 1}: ${getTrackPieceSpec(p.type).label}`}
              className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg border text-[9px] font-bold active:scale-95 ${
                isCurrent
                  ? 'border-sky-400 bg-sky-500/30 text-white'
                  : 'border-slate-700 bg-slate-900/80 text-slate-300'
              }`}
            >
              <TrackPieceIcon type={p.type} className="h-5 w-5" />
              <span className="leading-none">#{idx + 1}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex gap-2">
        <button
          type="button"
          data-testid="inspector-delete-single-section-btn"
          onClick={() => deleteSinglePiece(coasterId, activeIdx)}
          className="hit-target flex-1 rounded-xl border border-rose-500/60 bg-rose-950/60 px-2.5 py-2 text-xs font-bold text-rose-200 active:scale-95"
        >
          Delete section
        </button>
      </div>
      <button
        type="button"
        data-testid="inspector-edit-from-section-btn"
        onClick={() => editFromTrackSection(coasterId, activeIdx)}
        className="hit-target flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/70 bg-sky-600/30 px-3 text-xs font-extrabold text-sky-100 active:scale-95"
      >
        <Scissors className="h-4 w-4" aria-hidden="true" />
        Edit Track Starting From #{activeIdx + 1}
      </button>
    </div>
  );
});

