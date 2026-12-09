import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FastForward,
  Landmark,
  Pause,
  Play,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { getChallengeDef } from '@engine/challenges';
import { formatCurrency } from '@engine/economy';
import type { SimSpeed } from '@engine/types';
import { useGameStore } from '@store/useGameStore';

const SPEED_OPTIONS: readonly { speed: SimSpeed; label: string; short: string }[] = [
  { speed: 0, label: 'Pause simulation', short: '0x' },
  { speed: 1, label: 'Normal speed 1x', short: '1x' },
  { speed: 2, label: 'Fast speed 2x', short: '2x' },
  { speed: 4, label: 'Ultra speed 4x', short: '4x' },
];

export function TopHudBar() {
  const {
    infiniteMoney,
    cashCents,
    netProfitPerHourCents,
    formattedDate,
    guestCount,
    simSpeed,
    mode,
    challengeId,
    challengeStatus,
  } = useGameStore(
    useShallow((s) => {
      const ws = s.worldState;
      return {
        infiniteMoney: ws.finance.infiniteMoney,
        cashCents: ws.finance.cashCents,
        netProfitPerHourCents: ws.finance.netProfitPerHourCents,
        formattedDate: ws.calendar.formattedDate,
        guestCount: ws.guestCount,
        simSpeed: ws.simSpeed,
        mode: ws.mode,
        challengeId: ws.challengeId,
        challengeStatus: ws.challengeStatus,
      };
    }),
  );
  const muted = useGameStore((s) => s.muted);
  const setSimSpeed = useGameStore((s) => s.setSimSpeed);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const setChallengeHubOpen = useGameStore((s) => s.setChallengeHubOpen);
  const setFinanceModalOpen = useGameStore((s) => s.setFinanceModalOpen);
  const keepPlayingAfterWin = useGameStore((s) => s.keepPlayingAfterWin);
  const startChallenge = useGameStore((s) => s.startChallenge);
  const startSandbox = useGameStore((s) => s.startSandbox);
  const [challengeExpanded, setChallengeExpanded] = useState(false);

  const cashDisplay = infiniteMoney ? '∞' : formatCurrency(cashCents, true);

  const profitHr = netProfitPerHourCents;
  const profitPrefix = profitHr > 0 ? '+' : '';
  const profitDisplay = `${profitPrefix}${formatCurrency(profitHr, true)}/hr`;

  const challengeDef = mode === 'challenge' && challengeId ? getChallengeDef(challengeId) : undefined;
  const modeLabel = mode === 'challenge' && challengeDef ? `C${challengeDef.index}` : 'Park';

  const activeTierGoals = challengeStatus
    ? challengeStatus.achievedMedal === 'none'
      ? challengeStatus.bronzeProgress
      : challengeStatus.achievedMedal === 'bronze'
        ? challengeStatus.silverProgress
        : challengeStatus.goldProgress
    : [];

  const targetMedalLabel = challengeStatus
    ? challengeStatus.achievedMedal === 'none'
      ? 'Bronze'
      : challengeStatus.achievedMedal === 'bronze'
        ? 'Silver'
        : 'Gold'
    : 'Bronze';

  const metCount = activeTierGoals.filter((g) => g.met).length;

  return (
    <div className="pointer-events-none relative z-20 flex w-full flex-col">
      <header
        data-testid="top-hud"
        className="hud-top-bar pointer-events-auto safe-x flex w-full flex-col gap-0.5 border-b border-slate-700/80 bg-[#0d1b2a]/95 short-landscape:flex-row short-landscape:items-center short-landscape:justify-between short-landscape:gap-2"
      >
        {/* Telemetry Readouts */}
        <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] font-semibold tabular-nums short-landscape:justify-start short-landscape:gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              data-testid="hud-cash"
              className={`truncate font-bold ${
                !infiniteMoney && cashCents < 0 ? 'text-rose-400' : 'text-emerald-300'
              }`}
              title="Park Cash"
            >
              {cashDisplay}
            </span>
            <span
              data-testid="hud-profit-hr"
              className={`truncate ${
                profitHr >= 0 ? 'text-sky-300' : 'text-amber-300'
              }`}
              title="Net Profit per Hour"
            >
              {profitDisplay}
            </span>
            <span
              data-testid="hud-guests"
              className="flex shrink-0 items-center gap-0.5 text-slate-200"
              title="Guests in Park"
            >
              <Users className="h-3 w-3 text-slate-400" aria-hidden="true" />
              {guestCount}
            </span>
          </div>

          <span
            data-testid="hud-date"
            className="shrink-0 rounded bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-amber-200"
            title="Park Date"
          >
            {formattedDate}
          </span>
        </div>

        {/* Mode, Finance, Speed & Mute Controls (all >= 44x44px) */}
        <div className="flex shrink-0 items-center justify-between gap-1 short-landscape:justify-end">
          <button
            type="button"
            data-testid="hud-mode-btn"
            aria-label="Game Modes and Challenges"
            onClick={() => setChallengeHubOpen(true)}
            className="hit-target flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl border border-slate-600/80 bg-slate-800/95 px-1.5 text-xs font-semibold text-amber-300 active:scale-95"
          >
            <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] leading-none">{modeLabel}</span>
          </button>

          <button
            type="button"
            data-testid="hud-finance-btn"
            aria-label="Park Finances and Blueprints"
            onClick={() => setFinanceModalOpen(true)}
            className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600/80 bg-slate-800/95 text-emerald-300 active:scale-95"
          >
            <Landmark className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="flex items-center gap-1" role="group" aria-label="Simulation Speed">
            {SPEED_OPTIONS.map((opt) => {
              const active = simSpeed === opt.speed;
              return (
                <button
                  key={opt.speed}
                  type="button"
                  data-testid={`hud-speed-${opt.speed}`}
                  aria-label={opt.label}
                  aria-pressed={active}
                  onClick={() => setSimSpeed(opt.speed)}
                  className={`hit-target flex h-11 w-11 items-center justify-center rounded-xl border text-xs font-bold active:scale-95 ${
                    active
                      ? opt.speed === 0
                        ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                        : 'border-sky-400 bg-sky-500/25 text-sky-200'
                      : 'border-slate-700 bg-slate-800/90 text-slate-300'
                  }`}
                >
                  {opt.speed === 0 ? (
                    <Pause className="h-4 w-4" aria-hidden="true" />
                  ) : opt.speed === 1 ? (
                    <Play className="h-4 w-4" aria-hidden="true" />
                  ) : opt.speed === 4 ? (
                    <span className="flex items-center gap-0.5 text-[11px]">
                      <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                      4
                    </span>
                  ) : (
                    <span className="text-[11px]">{opt.short}</span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="hud-mute-btn"
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            aria-pressed={muted}
            onClick={toggleMute}
            className={`hit-target flex h-11 w-11 items-center justify-center rounded-xl border active:scale-95 ${
              muted
                ? 'border-rose-500/70 bg-rose-950/90 text-rose-300'
                : 'border-slate-600/80 bg-slate-800/95 text-emerald-300'
            }`}
          >
            {muted ? (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Active Challenge Progress Banner (compact 1-row pill by default, tap to expand) */}
      {mode === 'challenge' && challengeStatus && challengeDef && (
        <div className="pointer-events-none flex w-full justify-center px-2 pt-1">
          <div
            data-testid="challenge-status-banner"
            className={`pointer-events-auto flex max-w-full flex-col gap-1 rounded-xl border px-2.5 py-1 text-[11px] shadow-md short-landscape:px-1.5 short-landscape:py-0.5 ${
              challengeStatus.state === 'won'
                ? 'border-emerald-400/70 bg-emerald-950/95 text-emerald-100'
                : challengeStatus.state === 'failed'
                  ? 'border-rose-400/70 bg-rose-950/95 text-rose-100'
                  : 'border-amber-500/50 bg-slate-900/95 text-slate-100'
            }`}
          >
            <div className="flex min-w-0 items-center justify-between gap-1.5">
              <button
                type="button"
                aria-expanded={challengeExpanded}
                aria-label={challengeExpanded ? 'Collapse challenge goals' : 'Expand challenge goals'}
                onClick={() => setChallengeExpanded((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                <span
                  className={`truncate font-bold text-amber-200 ${
                    challengeStatus.state === 'won' || challengeStatus.state === 'failed'
                      ? 'short-landscape:hidden'
                      : ''
                  }`}
                >
                  {challengeDef.title}
                </span>
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                  {challengeStatus.state === 'won'
                    ? `Goal Complete (${challengeStatus.achievedMedal.toUpperCase()})`
                    : challengeStatus.state === 'failed'
                      ? 'Challenge Over'
                      : `${targetMedalLabel}: ${metCount}/${activeTierGoals.length} · ${challengeStatus.monthsRemaining}m`}
                </span>
                {challengeStatus.state === 'active' &&
                  challengeStatus.sustainedHoldSec > 0 && (
                    <span className="shrink-0 text-[10px] font-semibold text-emerald-300">
                      {Math.floor(challengeStatus.sustainedHoldSec)}/
                      {challengeStatus.sustainedRequiredSec}s
                    </span>
                  )}
                {challengeStatus.state === 'active' && activeTierGoals.length > 0 && (
                  <span className="ml-auto shrink-0 text-slate-400">
                    {challengeExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </span>
                )}
              </button>
            </div>

            {challengeExpanded &&
              challengeStatus.state === 'active' &&
              activeTierGoals.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 border-t border-slate-700/60 pt-1 text-[10px] text-slate-300">
                  {activeTierGoals.map((g) => (
                    <span
                      key={g.key}
                      className={`rounded px-1.5 py-0.5 ${
                        g.met
                          ? 'bg-emerald-900/70 text-emerald-200'
                          : 'bg-slate-800/80 text-slate-300'
                      }`}
                    >
                      {g.label}: {g.currentDisplay}/{g.targetDisplay}
                    </span>
                  ))}
                </div>
              )}

            {challengeStatus.state === 'won' && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={keepPlayingAfterWin}
                  className="hit-target inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white active:scale-95 short-landscape:px-2"
                >
                  Keep Playing
                </button>
                <button
                  type="button"
                  onClick={() => setChallengeHubOpen(true)}
                  className="hit-target inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-slate-800 px-3 text-[11px] font-semibold text-slate-200 active:scale-95 short-landscape:px-2"
                >
                  Hub
                </button>
              </div>
            )}

            {challengeStatus.state === 'failed' && (
              <div className="flex min-w-0 items-center gap-1.5">
                {challengeStatus.failReason && (
                  <span className="truncate text-[10px] text-rose-200 short-landscape:hidden">
                    {challengeStatus.failReason}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => startChallenge(challengeDef.id)}
                  className="hit-target inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg bg-rose-600 px-3 text-[11px] font-bold text-white active:scale-95 short-landscape:px-2"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => startSandbox()}
                  className="hit-target inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg bg-slate-800 px-3 text-[11px] font-semibold text-slate-200 active:scale-95 short-landscape:px-2"
                >
                  Sandbox
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
