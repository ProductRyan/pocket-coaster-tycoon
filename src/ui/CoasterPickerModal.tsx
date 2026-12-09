import { useEffect, useState } from 'react';
import { Layers, Sparkles, Wand2, X } from 'lucide-react';
import {
  COASTER_TYPE_LIST,
  isPieceAllowedForCoaster,
  WORLD_SCALE,
} from '@engine/coasters';
import { formatCurrency } from '@engine/economy';
import {
  getAllBlueprintsForProfile,
  useGameStore,
} from '@store/useGameStore';

const AI_PROMPT_PRESETS = [
  'Tall wooden coaster with airtime hills',
  'Double loop steel coaster with block brakes',
  'Inverted coaster with corkscrew and helix',
  'Giant hyper giga coaster with steep drops',
] as const;

export function CoasterPickerModal() {
  const coasterPickerOpen = useGameStore((s) => s.coasterPickerOpen);
  if (!coasterPickerOpen) {
    return null;
  }
  return <CoasterPickerModalContent />;
}

function CoasterPickerModalContent() {
  const coasterPickerOpen = useGameStore((s) => s.coasterPickerOpen);
  const worldState = useGameStore((s) => s.worldState);
  const profile = useGameStore((s) => s.profile);

  const setCoasterPickerOpen = useGameStore((s) => s.setCoasterPickerOpen);
  const createCoaster = useGameStore((s) => s.createCoaster);
  const selectCoaster = useGameStore((s) => s.selectCoaster);
  const loadBlueprint = useGameStore((s) => s.loadBlueprint);
  const generateAiCoaster = useGameStore((s) => s.generateAiCoaster);

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!coasterPickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCoasterPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [coasterPickerOpen, setCoasterPickerOpen]);

  const { allowedCoasterTypes, maxCoastersAllowed, coasters, finance } = worldState;
  const parkFull = coasters.length >= maxCoastersAllowed;
  const allBlueprints = getAllBlueprintsForProfile(profile);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setCoasterPickerOpen(false);
        }
      }}
    >
      <section
        data-testid="coaster-picker-modal"
        role="dialog"
        aria-label="Coaster Picker and Starter Blueprints"
        className="scroll-sheet safe-bottom w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-2xl border border-slate-600/80 bg-[#0f2133] p-4 text-slate-100 shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-700/70 pb-2">
          <div>
            <h2 className="text-base font-extrabold text-amber-300">
              Coasters &amp; Blueprints
            </h2>
            <p className="text-xs text-slate-300">
              {coasters.length}/{maxCoastersAllowed} coasters in park
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setCoasterPickerOpen(false)}
            className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* AI Coaster Designer */}
        <div
          data-testid="ai-coaster-section"
          className="mb-4 rounded-xl border border-violet-400/50 bg-gradient-to-br from-violet-950/60 to-slate-900/90 p-3"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-violet-200">
              <Wand2 className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
              AI Coaster Designer
            </h3>
            <span className="text-[10px] font-semibold text-violet-300/80">
              Describe &amp; Edit Any Section
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              data-testid="ai-coaster-prompt-input"
              value={aiPrompt}
              onChange={(e) => {
                setAiPrompt(e.target.value);
                if (aiError) setAiError(null);
              }}
              placeholder="e.g. Tall wooden coaster with airtime hills and helix"
              className="h-11 flex-1 rounded-xl border border-slate-600/80 bg-slate-950/80 px-3 text-xs text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none"
            />
            <button
              type="button"
              data-testid="ai-coaster-generate-btn"
              disabled={parkFull}
              onClick={() => {
                const res = generateAiCoaster(aiPrompt);
                if (!res.ok) {
                  setAiError(res.reason ?? 'Could not generate coaster.');
                } else {
                  setAiError(null);
                  setAiPrompt('');
                }
              }}
              className="hit-target flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-violet-400 bg-violet-600 px-4 text-xs font-extrabold text-white shadow active:scale-95 disabled:opacity-40"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Generate
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {AI_PROMPT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setAiPrompt(preset);
                  setAiError(null);
                }}
                className="rounded-lg border border-violet-500/40 bg-violet-950/60 px-2 py-1 text-[10px] font-semibold text-violet-200 active:scale-95"
              >
                {preset}
              </button>
            ))}
          </div>
          {aiError && (
            <div className="mt-2 rounded-lg border border-rose-500/50 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-medium text-rose-200">
              {aiError}
            </div>
          )}
        </div>

        {/* Active Park Coasters Switcher */}
        {coasters.length > 0 && (
          <div className="mb-4">
            <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-sky-300">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Active Park Coasters
            </h3>
            <div className="flex flex-wrap gap-2">
              {coasters.map((c) => {
                const isSelected = c.id === worldState.selectedCoasterId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      selectCoaster(c.id);
                      setCoasterPickerOpen(false);
                    }}
                    className={`hit-target flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold active:scale-95 ${
                      isSelected
                        ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                        : 'border-slate-700 bg-slate-800/80 text-slate-200'
                    }`}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: c.colors.trackPrimary }}
                      aria-hidden="true"
                    />
                    <span>{c.name}</span>
                    <span className="text-[10px] uppercase text-slate-400">
                      {c.status}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Build New Classic Coaster (5 RCT Types) */}
        <div className="mb-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-300">
            Build New Coaster
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {COASTER_TYPE_LIST.map((cfg) => {
              const allowed = allowedCoasterTypes.includes(cfg.id);
              const disabled = !allowed || parkFull;
              const maxMeters = Math.round(cfg.maxClearanceWz * WORLD_SCALE.WZ_METERS);
              const allowsLoop = isPieceAllowedForCoaster(cfg.id, 'loop_l');
              const allowsCorkscrew = isPieceAllowedForCoaster(cfg.id, 'corkscrew_l');

              return (
                <button
                  key={cfg.id}
                  type="button"
                  data-testid={`select-coaster-${cfg.id}`}
                  disabled={disabled}
                  onClick={() => createCoaster(cfg.id)}
                  className="hit-target flex flex-col items-start gap-1 rounded-xl border border-slate-700/80 bg-slate-900/80 p-3 text-left transition active:scale-[0.99] disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold text-white">
                      <span
                        className="inline-block h-3 w-3 rounded-full ring-1 ring-white/40"
                        style={{ backgroundColor: cfg.defaultColors.trackPrimary }}
                        aria-hidden="true"
                      />
                      {cfg.name}
                    </span>
                    <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                      {formatCurrency(cfg.trackPriceCents, false)}/pc
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{cfg.description}</p>
                  <div className="mt-0.5 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                      Max {maxMeters}m
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                      {cfg.maxTrains} trains
                    </span>
                    {allowsLoop && (
                      <span className="rounded bg-indigo-900/80 px-1.5 py-0.5 text-indigo-200">
                        Loops
                      </span>
                    )}
                    {allowsCorkscrew && (
                      <span className="rounded bg-rose-900/80 px-1.5 py-0.5 text-rose-200">
                        Corkscrew
                      </span>
                    )}
                    {cfg.hasCableLift && (
                      <span className="rounded bg-teal-900/80 px-1.5 py-0.5 text-teal-200">
                        Cable Lift
                      </span>
                    )}
                    {cfg.suspended && (
                      <span className="rounded bg-purple-900/80 px-1.5 py-0.5 text-purple-200">
                        Inverted
                      </span>
                    )}
                    {!allowed && (
                      <span className="rounded bg-rose-950 px-1.5 py-0.5 text-rose-300">
                        Restricted in challenge
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Built-In Starter & Saved Custom Blueprints */}
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Starter &amp; Saved Blueprints
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {allBlueprints.map((bp) => {
              const allowed = allowedCoasterTypes.includes(bp.coasterType);
              const affordable =
                finance.infiniteMoney || finance.cashCents >= bp.estimatedCostCents;
              const disabled = !allowed || parkFull || !affordable;
              return (
                <button
                  key={bp.id}
                  type="button"
                  data-testid={`load-blueprint-${bp.id}`}
                  disabled={disabled}
                  onClick={() => loadBlueprint(bp)}
                  className="hit-target flex flex-col items-start gap-1 rounded-xl border border-slate-700/80 bg-slate-900/75 p-2.5 text-left transition active:scale-[0.99] disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-white">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: bp.colors.trackPrimary }}
                        aria-hidden="true"
                      />
                      {bp.name}
                    </span>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold text-emerald-300">
                      {formatCurrency(bp.estimatedCostCents, true)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-300">
                    <span className="uppercase text-sky-300">
                      {bp.coasterType.replace('_', ' ')}
                    </span>
                    <span>· {bp.pieces.length} pcs</span>
                    {bp.previewRatings && (
                      <span>
                        · E {bp.previewRatings.excitement.toFixed(1)} / I{' '}
                        {bp.previewRatings.intensity.toFixed(1)}
                      </span>
                    )}
                    {!bp.builtIn && (
                      <span className="rounded bg-indigo-900/70 px-1 text-indigo-200">
                        Custom
                      </span>
                    )}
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
