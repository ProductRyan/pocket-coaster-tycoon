import { useEffect, useState } from 'react';
import { Copy, Download, Landmark, Upload, X } from 'lucide-react';
import {
  calculateWeeklyInterestCents,
  formatCurrency,
  RCT_MONTH_NAMES,
} from '@engine/economy';
import { useGameStore } from '@store/useGameStore';

export function FinanceModal() {
  const financeModalOpen = useGameStore((s) => s.financeModalOpen);
  if (!financeModalOpen) {
    return null;
  }
  return <FinanceModalContent />;
}

function FinanceModalContent() {
  const financeModalOpen = useGameStore((s) => s.financeModalOpen);
  const worldState = useGameStore((s) => s.worldState);

  const setFinanceModalOpen = useGameStore((s) => s.setFinanceModalOpen);
  const borrowLoan = useGameStore((s) => s.borrowLoan);
  const repayLoan = useGameStore((s) => s.repayLoan);
  const repayAllLoan = useGameStore((s) => s.repayAllLoan);
  const canBorrowLoan = useGameStore((s) => s.canBorrowLoan);
  const canRepayLoan = useGameStore((s) => s.canRepayLoan);
  const exportSelectedBlueprintJson = useGameStore(
    (s) => s.exportSelectedBlueprintJson,
  );
  const importBlueprintFromJson = useGameStore((s) => s.importBlueprintFromJson);

  const [jsonInput, setJsonInput] = useState('');
  const [blueprintFeedback, setBlueprintFeedback] = useState<string | null>(null);
  const [blueprintError, setBlueprintError] = useState<string | null>(null);

  useEffect(() => {
    setBlueprintError(null);
    setBlueprintFeedback(null);
    if (!financeModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFinanceModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      setBlueprintError(null);
      setBlueprintFeedback(null);
    };
  }, [financeModalOpen, setFinanceModalOpen]);

  const { finance } = worldState;
  const canBorrow = canBorrowLoan(1);
  const canRepay = canRepayLoan(1);
  const canRepayAll =
    !finance.infiniteMoney &&
    finance.loanCents > 0 &&
    finance.cashCents >= finance.loanCents;
  const weeklyInterest = calculateWeeklyInterestCents(
    finance.loanCents,
    finance.interestRatePct,
  );

  const handleExport = () => {
    setBlueprintError(null);
    setBlueprintFeedback(null);
    const res = exportSelectedBlueprintJson();
    if (!res.ok) {
      setBlueprintError(res.error);
      return;
    }
    setJsonInput(res.json);
    setBlueprintFeedback('Coaster blueprint JSON ready.');
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(res.json).catch(() => {});
      }
    } catch {
      // Clipboard optional in non-secure or headless contexts
    }
  };

  const handleImport = () => {
    setBlueprintError(null);
    setBlueprintFeedback(null);
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      setBlueprintError('Invalid blueprint JSON: input is empty.');
      return;
    }
    const res = importBlueprintFromJson(trimmed);
    if (!res.ok) {
      setBlueprintError(res.error ?? 'Failed to parse blueprint JSON.');
      return;
    }
    setBlueprintFeedback(`Loaded blueprint "${res.name ?? 'Coaster'}" into park.`);
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setFinanceModalOpen(false);
        }
      }}
    >
      <section
        data-testid="finance-modal"
        role="dialog"
        aria-label="Park Finances and Blueprint Sharing"
        className="scroll-sheet safe-bottom w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-2xl border border-slate-600/80 bg-[#0f2133] p-4 text-slate-100 shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-700/70 pb-2">
          <div className="flex items-center gap-2">
            <Landmark className="h-5 w-5 text-emerald-300" aria-hidden="true" />
            <h2 className="text-base font-extrabold text-amber-300">
              Park Finances &amp; Blueprints
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setFinanceModalOpen(false)}
            className="hit-target flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Bank Loan Panel */}
        <div className="mb-4 rounded-xl border border-slate-700/80 bg-slate-900/75 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] uppercase text-slate-400">Bank Loan</div>
              <div
                data-testid="loan-value"
                className="text-xl font-extrabold tabular-nums text-amber-300"
              >
                {formatCurrency(finance.loanCents, true)}
              </div>
              <div className="text-[11px] text-slate-400">
                Max {formatCurrency(finance.maxLoanCents, true)} ·{' '}
                {finance.interestRatePct}% APR (~
                {formatCurrency(weeklyInterest, false)}/wk)
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="loan-repay-btn"
                disabled={!canRepay}
                onClick={() => repayLoan(1)}
                className="hit-target rounded-xl border border-emerald-500/60 bg-emerald-950/75 px-3 py-2 text-xs font-bold text-emerald-200 active:scale-95 disabled:opacity-35"
              >
                -$1,000 Repay
              </button>
              <button
                type="button"
                data-testid="loan-borrow-btn"
                disabled={!canBorrow}
                onClick={() => borrowLoan(1)}
                className="hit-target rounded-xl border border-amber-500/60 bg-amber-950/75 px-3 py-2 text-xs font-bold text-amber-200 active:scale-95 disabled:opacity-35"
              >
                +$1,000 Borrow
              </button>
              {canRepayAll && (
                <button
                  type="button"
                  onClick={() => repayAllLoan()}
                  className="hit-target rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white active:scale-95"
                >
                  Pay Full Loan
                </button>
              )}
            </div>
          </div>

          {finance.infiniteMoney && (
            <div className="rounded-lg bg-sky-950/60 px-2.5 py-1.5 text-xs text-sky-200">
              Infinite Money is active in Sandbox. Toggle it off in Park Modes to
              manage park cash and bank loans.
            </div>
          )}
        </div>

        {/* Hourly & Lifetime Ledger */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Cash</div>
            <div className="text-sm font-bold tabular-nums text-emerald-300">
              {finance.infiniteMoney ? '∞' : formatCurrency(finance.cashCents, true)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Ticket Rev/hr</div>
            <div className="text-sm font-bold tabular-nums text-sky-300">
              +{formatCurrency(finance.ticketRevenuePerHourCents, false)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Upkeep + Int/hr</div>
            <div className="text-sm font-bold tabular-nums text-rose-300">
              -
              {formatCurrency(
                finance.runningCostPerHourCents + finance.loanInterestPerHourCents,
                false,
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Net Profit/hr</div>
            <div className="text-sm font-bold tabular-nums text-white">
              {finance.netProfitPerHourCents >= 0 ? '+' : ''}
              {formatCurrency(finance.netProfitPerHourCents, false)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Lifetime Profit</div>
            <div className="text-sm font-bold tabular-nums text-amber-200">
              {formatCurrency(finance.lifetimeProfitCents, true)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Guests Served</div>
            <div className="text-sm font-bold tabular-nums text-slate-100">
              {finance.totalGuestsServed.toLocaleString('en-US')}
            </div>
          </div>
        </div>

        {/* Monthly Cashflow History */}
        <div className="mb-4 rounded-xl border border-slate-700/70 bg-slate-900/65 p-2.5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-300">
            Monthly Cashflow Ledger
          </h3>
          {finance.monthlyHistory.length === 0 ? (
            <p className="text-xs text-slate-400">
              Monthly records appear as park months complete.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] tabular-nums">
                <thead className="border-b border-slate-700 text-slate-400">
                  <tr>
                    <th className="py-1 pr-2">Month</th>
                    <th className="py-1 pr-2">Tickets</th>
                    <th className="py-1 pr-2">Build</th>
                    <th className="py-1 pr-2">Upkeep</th>
                    <th className="py-1">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {finance.monthlyHistory.map((row) => {
                    const mName =
                      RCT_MONTH_NAMES[(row.month - 1) % RCT_MONTH_NAMES.length] ??
                      `M${row.month}`;
                    return (
                      <tr
                        key={`${row.year}-${row.month}`}
                        className="border-b border-slate-800/60"
                      >
                        <td className="py-1 pr-2 text-slate-200">
                          {mName} Y{row.year}
                        </td>
                        <td className="py-1 pr-2 text-emerald-300">
                          {formatCurrency(row.ticketSalesCents, true)}
                        </td>
                        <td className="py-1 pr-2 text-amber-300">
                          {formatCurrency(row.constructionCents, true)}
                        </td>
                        <td className="py-1 pr-2 text-rose-300">
                          {formatCurrency(
                            row.rideUpkeepCents + row.loanInterestCents,
                            true,
                          )}
                        </td>
                        <td
                          className={`py-1 font-bold ${
                            row.netCashflowCents >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {formatCurrency(row.netCashflowCents, true)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Blueprint JSON Sharing */}
        <div className="rounded-xl border border-slate-700/70 bg-slate-900/65 p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-sky-300">
              Blueprint JSON Sharing
            </h3>
            <span className="text-[10px] text-slate-400">
              Save &amp; share coaster layouts
            </span>
          </div>

          <textarea
            aria-label="Blueprint JSON"
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder="Paste coaster blueprint JSON here..."
            rows={4}
            className="mb-2 w-full rounded-xl border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-slate-100 placeholder:text-slate-500"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="blueprint-export-btn"
              onClick={handleExport}
              className="hit-target flex items-center gap-1.5 rounded-xl border border-sky-500/60 bg-sky-950/75 px-3 py-2 text-xs font-bold text-sky-200 active:scale-95"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Selected
            </button>

            <button
              type="button"
              data-testid="blueprint-import-btn"
              onClick={handleImport}
              className="hit-target flex items-center gap-1.5 rounded-xl border border-emerald-500/60 bg-emerald-950/75 px-3 py-2 text-xs font-bold text-emerald-200 active:scale-95"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Load Blueprint JSON
            </button>

            {jsonInput.trim().length > 0 && (
              <button
                type="button"
                onClick={() => {
                  try {
                    void navigator.clipboard?.writeText(jsonInput).catch(() => {});
                  } catch {
                    // Ignore
                  }
                }}
                className="hit-target flex items-center gap-1 rounded-xl border border-slate-600 bg-slate-800 px-2.5 py-2 text-xs font-semibold text-slate-200"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </button>
            )}
          </div>

          {blueprintError && (
            <div
              role="alert"
              className="mt-2 rounded-xl border border-rose-400/70 bg-rose-950/90 px-3 py-2 text-xs font-semibold text-rose-100"
            >
              {blueprintError}
            </div>
          )}

          {blueprintFeedback && !blueprintError && (
            <div
              role="status"
              className="mt-2 rounded-xl border border-emerald-400/60 bg-emerald-950/80 px-3 py-2 text-xs font-semibold text-emerald-100"
            >
              {blueprintFeedback}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
