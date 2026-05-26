import { useEffect, useState } from "react";
import type { AnonymityDto } from "../lib/api";
import { abbrev } from "../lib/hex";

interface Props {
  targetId: string | null;
  anonymity: AnonymityDto | null;
}

type HuntState =
  | { kind: "idle" }
  | { kind: "identifying"; address: string }
  | { kind: "miss"; address: string }
  | { kind: "hit"; address: string };

export function Hunt({ targetId, anonymity }: Props) {
  const [state, setState] = useState<HuntState>({ kind: "idle" });

  // Reset hunting state when the target changes.
  useEffect(() => {
    setState({ kind: "idle" });
  }, [targetId]);

  const candidates = anonymity?.candidates ?? [];

  const onPick = (address: string) => {
    if (state.kind === "identifying") return;
    setState({ kind: "identifying", address });
    // MVP: 10–12s variable. Resolves "hit" iff the picked address actually
    // matches the target's player_id (Poseidon([address]) == player_id).
    // For the MVP we approximate: if the operator's candidate count is 1, the
    // only candidate is a hit; otherwise we treat any pick as a miss.
    // TODO: replace with the real on-chain hash check (or a backend endpoint).
    const ms = 10000 + Math.floor(Math.random() * 2000);
    setTimeout(() => {
      const isOnlyCandidate =
        anonymity?.candidate_count === 1 && candidates[0] === address;
      setState(isOnlyCandidate ? { kind: "hit", address } : { kind: "miss", address });
    }, ms);
  };

  const onSnipe = () => {
    if (state.kind !== "hit" || !targetId) return;
    // TODO: send `identify_player(claimed_address, player_id)` on-chain.
    // This is a plain invoke (no SNIP-36 proof), so it can go through a
    // connected wallet (get-starknet) once that's wired up.
    alert(`TODO: snipe ${state.address}\nplayer_id ${targetId}`);
  };

  if (!targetId) {
    return (
      <section className="bg-panel border-t border-edge h-full p-6 flex items-center justify-center">
        <p className="text-muted text-sm italic">
          Click a player in the leaderboard to start hunting.
        </p>
      </section>
    );
  }

  return (
    <section className="bg-panel border-t border-edge h-full flex flex-col p-6 min-h-0 overflow-auto">
      <header className="mb-4 flex items-baseline justify-between">
        <div>
          <h2 className="text-ink text-sm uppercase tracking-widest">Hunt</h2>
          <p className="text-muted text-xs mt-1 font-mono">
            target player_id <span className="text-ink">{abbrev(targetId, 8, 6)}</span>
          </p>
        </div>
        <div className="text-right">
          <div className="text-muted text-xs uppercase tracking-widest">candidates</div>
          <div className="text-2xl font-mono text-ink tabular-nums">
            {anonymity?.candidate_count ?? "—"}
          </div>
        </div>
      </header>

      {state.kind === "identifying" && (
        <Identifying address={state.address} />
      )}
      {state.kind === "miss" && (
        <ResultMiss address={state.address} onTryAgain={() => setState({ kind: "idle" })} />
      )}
      {state.kind === "hit" && (
        <ResultHit address={state.address} onSnipe={onSnipe} />
      )}

      {state.kind === "idle" && (
        <Cloud candidates={candidates} onPick={onPick} />
      )}
    </section>
  );
}

function Cloud({ candidates, onPick }: { candidates: string[]; onPick: (a: string) => void }) {
  if (candidates.length === 0) {
    return (
      <p className="text-muted text-sm italic">
        No candidates. (Roster not published yet, or no addresses match this player's
        disclosures.)
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {candidates.map((addr) => (
        <button
          key={addr}
          onClick={() => onPick(addr)}
          className="px-3 py-1.5 font-mono text-xs bg-edge/40 border border-edge text-ink rounded hover:border-accent hover:bg-accent/10 transition-colors"
          title={addr}
        >
          {abbrev(addr, 8, 6)}
        </button>
      ))}
    </div>
  );
}

function Identifying({ address }: { address: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 gap-4">
      <div className="relative w-20 h-20">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-accent border-t-transparent animate-spin"></div>
      </div>
      <div className="text-ink uppercase tracking-widest text-sm">Identifying…</div>
      <div className="font-mono text-xs text-muted">{abbrev(address, 12, 8)}</div>
    </div>
  );
}

function ResultMiss({ address, onTryAgain }: { address: string; onTryAgain: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-8 gap-3">
      <div className="text-danger text-lg">Not the person you're looking for.</div>
      <div className="font-mono text-xs text-muted">{abbrev(address, 12, 8)}</div>
      <button
        onClick={onTryAgain}
        className="mt-2 px-4 py-1.5 text-sm border border-edge text-muted hover:text-ink hover:border-muted rounded uppercase tracking-widest"
      >
        Try another
      </button>
    </div>
  );
}

function ResultHit({ address, onSnipe }: { address: string; onSnipe: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-8 gap-3">
      <div className="text-success text-2xl font-medium">You got them!</div>
      <div className="font-mono text-xs text-muted">{abbrev(address, 12, 8)}</div>
      <button
        onClick={onSnipe}
        className="mt-3 px-6 py-2 bg-success/20 hover:bg-success/30 border border-success text-success rounded font-medium uppercase tracking-widest text-sm"
      >
        Snipe them
      </button>
    </div>
  );
}
