import { Sparkles, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useGameStore } from '@store/useGameStore';

export function OnboardingToast() {
  const {
    hasSelectedCoaster,
    piecesLength,
    stationLengthTiles,
    selectedPieceType,
    onboardingDismissed,
    inspectorOpen,
    coasterPickerOpen,
    challengeHubOpen,
    financeModalOpen,
  } = useGameStore(
    useShallow((s) => {
      const ws = s.worldState;
      const selected =
        ws.coasters.find((c) => c.id === ws.selectedCoasterId) ?? null;
      return {
        hasSelectedCoaster: Boolean(selected),
        piecesLength: selected?.pieces.length ?? 0,
        stationLengthTiles: selected?.stationLengthTiles ?? 0,
        selectedPieceType: ws.buildState.selectedPieceType,
        onboardingDismissed: s.onboardingDismissed,
        inspectorOpen: s.inspectorOpen,
        coasterPickerOpen: s.coasterPickerOpen,
        challengeHubOpen: s.challengeHubOpen,
        financeModalOpen: s.financeModalOpen,
      };
    }),
  );
  const dismissOnboarding = useGameStore((s) => s.dismissOnboarding);

  if (
    onboardingDismissed ||
    inspectorOpen ||
    coasterPickerOpen ||
    challengeHubOpen ||
    financeModalOpen
  ) {
    return null;
  }

  let tipText: string | null = null;
  if (hasSelectedCoaster && piecesLength === 0) {
    tipText = 'Tap grass to position station, then tap Build 3x to start your track.';
  } else if (
    hasSelectedCoaster &&
    stationLengthTiles >= 3 &&
    piecesLength === stationLengthTiles &&
    selectedPieceType === 'station'
  ) {
    tipText = 'Station ready! Pick Straight or Slopes to build your lift hill.';
  }

  if (!tipText) {
    return null;
  }

  return (
    <div className="pointer-events-none flex w-full justify-center px-3 pb-1 short-landscape:hidden">
      <div className="pointer-events-auto flex max-w-sm items-center gap-1.5 rounded-full border border-sky-400/50 bg-slate-900/95 py-0.5 pl-3 pr-1 text-[11px] font-medium text-sky-100 shadow-lg">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
        <span className="truncate">{tipText}</span>
        <button
          type="button"
          onClick={dismissOnboarding}
          aria-label="Dismiss tip"
          className="hit-target flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 active:scale-95"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
