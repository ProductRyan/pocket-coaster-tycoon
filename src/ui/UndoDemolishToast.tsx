import { RotateCcw, X } from 'lucide-react';
import { useGameStore } from '@store/useGameStore';

export function UndoDemolishToast() {
  const lastDemolished = useGameStore((s) => s.lastDemolishedCoaster);
  const undoDemolishCoaster = useGameStore((s) => s.undoDemolishCoaster);
  const dismissUndoDemolish = useGameStore((s) => s.dismissUndoDemolish);

  if (!lastDemolished) {
    return null;
  }

  return (
    <div
      data-testid="undo-demolish-toast"
      className="pointer-events-none flex w-full justify-center px-3 pb-1.5"
    >
      <div className="pointer-events-auto flex max-w-sm items-center gap-2 rounded-full border border-amber-400/60 bg-slate-900/95 py-1 pl-3.5 pr-1 text-xs font-medium text-slate-100 shadow-xl">
        <span className="truncate">
          Deleted <b>{lastDemolished.name}</b>
        </span>
        <button
          type="button"
          data-testid="undo-demolish-btn"
          onClick={() => undoDemolishCoaster()}
          className="hit-target flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1 text-xs font-bold text-slate-900 active:scale-95"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Undo
        </button>
        <button
          type="button"
          data-testid="dismiss-undo-demolish-btn"
          onClick={dismissUndoDemolish}
          aria-label="Dismiss undo"
          className="hit-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 active:scale-95"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
