import { useEffect, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { useGameStore } from '@store/useGameStore';

const TARGET_TESTID = 'dock-new-coaster-btn';

/**
 * Shown on load whenever the park has no coaster yet. Points at the
 * Coasters button in the bottom dock. Reappears on every fresh load until
 * a coaster exists.
 */
export function StartHereModal() {
  const hasCoaster = useGameStore((s) => s.worldState.coasters.length > 0);
  const anyModalOpen = useGameStore(
    (s) => s.coasterPickerOpen || s.challengeHubOpen || s.financeModalOpen || s.inspectorOpen,
  );
  const setCoasterPickerOpen = useGameStore((s) => s.setCoasterPickerOpen);
  const [dismissed, setDismissed] = useState(false);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const visible = !hasCoaster && !dismissed && !anyModalOpen;

  useEffect(() => {
    if (!visible) return;
    const measure = () => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${TARGET_TESTID}"]`);
      if (!el) return setRect(null);
      const r = el.getBoundingClientRect();
      setRect({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    measure();
    const id = window.setInterval(measure, 500);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [visible]);

  if (!visible || !rect) return null;

  const cx = rect.left + rect.width / 2;
  const cardW = Math.min(280, window.innerWidth - 24);
  const cardLeft = Math.max(12, Math.min(window.innerWidth - cardW - 12, cx - cardW / 2));

  return (
    <div data-testid="start-here-modal" className="pointer-events-none fixed inset-0 z-40">
      <div
        className="absolute animate-pulse rounded-2xl border-2 border-amber-300 shadow-[0_0_0_4px_rgba(251,191,36,0.25),0_0_18px_rgba(251,191,36,0.7)]"
        style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }}
      />
      <div
        className="pointer-events-auto absolute rounded-2xl border border-amber-300/70 bg-slate-900/95 p-3 text-center shadow-2xl"
        style={{ left: cardLeft, width: cardW, bottom: window.innerHeight - rect.top + 18 }}
      >
        <div className="text-sm font-extrabold uppercase tracking-wide text-amber-300">Start here</div>
        <p className="mt-1 text-xs text-slate-200">
          Tap the <b>Coasters</b> button to pick a coaster type and begin building your first ride.
        </p>
        <div className="mt-2 flex justify-center gap-2">
          <button
            type="button"
            data-testid="start-here-open-btn"
            onClick={() => {
              setDismissed(true);
              setCoasterPickerOpen(true);
            }}
            className="hit-target rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-900 active:scale-95"
          >
            Choose a coaster
          </button>
          <button
            type="button"
            data-testid="start-here-dismiss-btn"
            onClick={() => setDismissed(true)}
            className="hit-target rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-300 active:scale-95"
          >
            Not now
          </button>
        </div>
        <ArrowDown
          className="absolute h-6 w-6 -translate-x-1/2 animate-bounce text-amber-300"
          style={{ left: cx - cardLeft, bottom: -26 }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
