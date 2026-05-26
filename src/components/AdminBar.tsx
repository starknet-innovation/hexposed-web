import { useEffect, useState } from "react";
import { SEED_PLAYERS, disclosedCount, mockStore } from "../mock/store";

interface Props {
  /** Bumps every time the store changes — drives re-renders for `threshold` etc. */
  storeVersion: number;
}

export function AdminBar({ storeVersion }: Props) {
  const [s, setS] = useState(() => mockStore.get());

  useEffect(() => {
    setS(mockStore.get());
  }, [storeVersion]);

  const [confirmingReset, setConfirmingReset] = useState(false);

  const activeBelowThreshold = s.players.filter(
    (p) => p.status === "active" && disclosedCount(p) < s.game.threshold + 1,
  ).length;

  return (
    <div className="bg-warn/5 border-b border-warn/30 px-4 py-2 flex items-center gap-6 text-sm">
      <span className="text-warn text-xs font-mono uppercase tracking-widest">
        Mock&nbsp;mode
      </span>

      {/* Impersonate */}
      <label className="flex items-center gap-2">
        <span className="text-muted text-xs uppercase tracking-widest">Play as</span>
        <select
          value={s.impersonating}
          onChange={(e) => mockStore.setImpersonating(e.target.value)}
          className="bg-bg border border-edge rounded px-2 py-1 text-ink font-mono text-sm focus:outline-none focus:border-accent"
        >
          {SEED_PLAYERS.map((p) => {
            const cur = s.players.find((x) => x.handle === p.handle);
            const status = cur?.status === "eliminated" ? " (eliminated)" : "";
            return (
              <option key={p.handle} value={p.handle}>
                {p.handle}
                {status}
              </option>
            );
          })}
        </select>
      </label>

      {/* Threshold */}
      <div className="flex items-center gap-3">
        <span className="text-muted text-xs uppercase tracking-widest">Threshold</span>
        <span className="font-mono text-ink tabular-nums">{s.game.threshold}</span>
        <button
          onClick={() => mockStore.advanceThreshold()}
          className="px-3 py-1 border border-edge text-muted hover:text-ink hover:border-muted rounded text-xs uppercase tracking-widest"
          title={
            activeBelowThreshold > 0
              ? `Advancing will eliminate ${activeBelowThreshold} player(s) below the new threshold`
              : "Advance threshold by 1"
          }
        >
          + advance
        </button>
        {activeBelowThreshold > 0 && (
          <span className="text-warn text-xs">
            ↑ would eliminate {activeBelowThreshold}
          </span>
        )}
      </div>

      <div className="flex-1" />

      {/* Reset */}
      {confirmingReset ? (
        <span className="flex items-center gap-2">
          <span className="text-muted text-xs">Reset all state?</span>
          <button
            onClick={() => {
              mockStore.reset();
              setConfirmingReset(false);
            }}
            className="px-3 py-1 bg-danger/20 border border-danger text-danger rounded text-xs uppercase tracking-widest"
          >
            yes, reset
          </button>
          <button
            onClick={() => setConfirmingReset(false)}
            className="px-2 py-1 text-xs text-muted hover:text-ink"
          >
            cancel
          </button>
        </span>
      ) : (
        <button
          onClick={() => setConfirmingReset(true)}
          className="px-3 py-1 border border-edge text-muted hover:text-ink hover:border-muted rounded text-xs uppercase tracking-widest"
        >
          reset
        </button>
      )}
    </div>
  );
}

