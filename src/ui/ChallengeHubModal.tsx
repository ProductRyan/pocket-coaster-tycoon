import { useEffect } from 'react';
import { Award, Infinity as InfinityIcon, Settings, Trophy, X } from 'lucide-react';
import { CHALLENGES } from '@engine/challenges';
import { getCoasterConfig } from '@engine/coasters';
import { formatCurrency } from '@engine/economy';
import type { ChallengeGoals } from '@engine/types';
import { useGameStore } from '@store/useGameStore';

function formatGoalSummary(goals: ChallengeGoals): string {
  const parts: string[] = [];
  if (goals.minDistinctCoasterTypes) {
    parts.push(`${goals.minDistinctCoasterTypes}+ types`);
  }
  if (goals.minExcitement !== undefined) {
    parts.push(`E≥${goals.minExcitement.toFixed(1)}`);
  }
  if (goals.maxIntensity !== undefined) {
    parts.push(`I≤${goals.maxIntensity.toFixed(1)}`);
  }
  if (goals.minNetProfitPerHourCents !== undefined) {
    parts.push(`Profit≥${formatCurrency(goals.minNetProfitPerHourCents, true)}/hr`);
  }
  if (goals.minThroughputPerHour !== undefined) {
    parts.push(`${goals.minThroughputPerHour}/hr`);
  }
  if (goals.minTrains !== undefined) {
    parts.push(`${goals.minTrains}+ trains`);
  }
  if (goals.maxLoanCents === 0) {
    parts.push('$0 loan');
  }
  return parts.join(' · ');
}

export function ChallengeHubModal() {
  const challengeHubOpen = useGameStore((s) => s.challengeHubOpen);
  if (!challengeHubOpen) {
    return null;
  }
  return <ChallengeHubModalContent />;
}

function ChallengeHubModalContent() {
  const challengeHubOpen = useGameStore((s) => s.challengeHubOpen);
  const worldState = useGameStore((s) => s.worldState);
  const profile = useGameStore((s) => s.profile);
  const cameraState = useGameStore((s) => s.cameraState);

  const setChallengeHubOpen = useGameStore((s) => s.setChallengeHubOpen);
  const startSandbox = useGameStore((s) => s.startSandbox);
  const setSandboxOptions = useGameStore((s) => s.setSandboxOptions);
  const startChallenge = useGameStore((s) => s.startChallenge);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const toggleHeightMarkers = useGameStore((s) => s.toggleHeightMarkers);
  const toggleGForceOverlay = useGameStore((s) => s.toggleGForceOverlay);

  useEffect(() => {
    if (!challengeHubOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChallengeHubOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [challengeHubOpen, setChallengeHubOpen]);

  const { mode, challengeId, sandboxSettings } = worldState;
  const { settings, challengeProgress } = profile;

  const setSwitchAttr = (el: HTMLInputElement | null) => {
    if (el) {
      el.setAttribute('switch', '');
    }
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setChallengeHubOpen(false);
        }
      }}
    >
      <section
        data-testid="challenge-hub-modal"
        role="dialog"
        aria-label="Game Modes, Challenges and Settings"
        className="scroll-sheet safe-bottom w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-2xl border border-slate-600/80 bg-[#0f2133] p-4 text-slate-100 shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-700/70 pb-2">
          <div>
            <h2 className="text-base font-extrabold text-amber-300">
              Park Modes &amp; RCT Challenges
            </h2>
            <p className="text-xs text-slate-300">
              Switch between Unlimited Sandbox and 6 curated coaster scenarios
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setChallengeHubOpen(false)}
            className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Unlimited Sandbox Mode */}
        <div className="mb-4 rounded-xl border border-sky-500/40 bg-slate-900/75 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-extrabold text-sky-200">
                <InfinityIcon className="h-4 w-4 text-sky-300" aria-hidden="true" />
                Unlimited Sandbox (32×32)
              </div>
              <p className="text-xs text-slate-300">
                All 5 coaster types, starter blueprints &amp; customizable park rules
              </p>
            </div>
            <button
              type="button"
              data-testid="mode-sandbox-btn"
              onClick={() =>
                startSandbox({
                  infiniteMoney: true,
                  freezeRideAge: settings.freezeRideAge,
                  disableBreakdowns: settings.disableBreakdowns,
                })
              }
              className={`hit-target rounded-xl px-4 py-2.5 text-xs font-extrabold text-white shadow active:scale-95 ${
                mode === 'sandbox'
                  ? 'bg-emerald-600'
                  : 'bg-sky-600'
              }`}
            >
              {mode === 'sandbox' ? 'Reset Sandbox' : 'Enter Sandbox'}
            </button>
          </div>

          {mode === 'sandbox' && (
            <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-800 pt-2.5 sm:grid-cols-3">
              <label className="hit-target flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-800/70 px-2.5 py-1.5 text-xs">
                <span>Infinite Cash</span>
                <input
                  type="checkbox"
                  checked={sandboxSettings.infiniteMoney}
                  onChange={(e) =>
                    setSandboxOptions({ infiniteMoney: e.target.checked })
                  }
                  ref={setSwitchAttr}
                  className="h-5 w-10 accent-emerald-400"
                />
              </label>

              <label className="hit-target flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-800/70 px-2.5 py-1.5 text-xs">
                <span>Freeze Ride Age</span>
                <input
                  type="checkbox"
                  checked={sandboxSettings.freezeRideAge}
                  onChange={(e) =>
                    setSandboxOptions({ freezeRideAge: e.target.checked })
                  }
                  ref={setSwitchAttr}
                  className="h-5 w-10 accent-emerald-400"
                />
              </label>

              <label className="hit-target flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-800/70 px-2.5 py-1.5 text-xs">
                <span>No Breakdowns</span>
                <input
                  type="checkbox"
                  checked={sandboxSettings.disableBreakdowns}
                  onChange={(e) =>
                    setSandboxOptions({ disableBreakdowns: e.target.checked })
                  }
                  ref={setSwitchAttr}
                  className="h-5 w-10 accent-emerald-400"
                />
              </label>
            </div>
          )}
        </div>

        {/* Display & Sim Preferences */}
        <div className="mb-4 rounded-xl border border-slate-700/70 bg-slate-900/60 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-300">
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            Display Preferences
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() =>
                updateSettings({
                  preferredUnits:
                    settings.preferredUnits === 'imperial' ? 'metric' : 'imperial',
                })
              }
              className="hit-target flex items-center justify-between rounded-lg bg-slate-800/80 px-2.5 py-2 text-xs font-semibold text-slate-200"
            >
              <span>Units</span>
              <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[11px] uppercase text-amber-200">
                {settings.preferredUnits}
              </span>
            </button>

            <label className="hit-target flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-800/80 px-2.5 py-2 text-xs">
              <span>Height Poles</span>
              <input
                type="checkbox"
                checked={cameraState.showHeightMarkers}
                onChange={toggleHeightMarkers}
                ref={setSwitchAttr}
                className="h-5 w-10 accent-emerald-400"
              />
            </label>

            <label className="hit-target flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-800/80 px-2.5 py-2 text-xs">
              <span>G-Force Track</span>
              <input
                type="checkbox"
                checked={cameraState.showGForceOverlay}
                onChange={toggleGForceOverlay}
                ref={setSwitchAttr}
                className="h-5 w-10 accent-amber-400"
              />
            </label>
          </div>
        </div>

        {/* 6 Curated RCT Coaster Challenges */}
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-300">
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            6 Curated RCT Coaster Challenges
          </h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {CHALLENGES.map((ch) => {
              const record = challengeProgress[ch.id];
              const isCurrent = mode === 'challenge' && challengeId === ch.id;
              const allowedNames = ch.allowedCoasterTypes
                .map((id) => getCoasterConfig(id).shortName)
                .join(', ');

              return (
                <button
                  key={ch.id}
                  type="button"
                  data-testid={`challenge-card-${ch.id}`}
                  onClick={() => startChallenge(ch.id)}
                  className={`hit-target flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition active:scale-[0.99] ${
                    isCurrent
                      ? 'border-amber-400 bg-slate-800/95'
                      : 'border-slate-700/80 bg-slate-900/80'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-white">
                      {ch.index}. {ch.title}
                    </span>
                    {record && record.bestMedal !== 'none' ? (
                      <span className="flex shrink-0 items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                        <Award className="h-3 w-3" aria-hidden="true" />
                        {record.bestMedal}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                        {ch.difficulty.replace('_', '-')}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-300">{ch.subtitle}</p>

                  <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
                      Cash {formatCurrency(ch.startingCashCents, true)}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-300">
                      Loan {formatCurrency(ch.initialLoanCents, true)}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                      {ch.timeLimitMonths} mo · {ch.mapSize}×{ch.mapSize}
                    </span>
                  </div>

                  <div className="text-[10px] text-slate-400">
                    Coasters: {allowedNames}
                  </div>
                  <div className="text-[10px] text-amber-200/90">
                    Bronze: {formatGoalSummary(ch.bronzeGoals)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
