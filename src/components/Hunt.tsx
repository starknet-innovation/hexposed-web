import { useEffect, useMemo, useState } from "react";
import type { AnonymityDto } from "../lib/api";
import { abbrev, addressNibbles, fmtNum } from "../lib/hex";
import { useNowTick } from "../hooks/usePolling";
import { mockStore } from "../mock/store";

/** Stats for the target row in the leaderboard, computed in App. */
export interface TargetStats {
  disclosedCount: number;
  /** 1-based rank by descending points; matches the leaderboard's default order. */
  rank: number;
  /** Points/min at the target's current state (count² × k × 60). */
  perMin: bigint;
}

/**
 * Cap on rendered candidate rows. With a 1 000 000-address starting roster,
 * an undisclosed target has ~1 M candidates — rendering them all is tens of
 * millions of DOM nodes (each row is one span per nibble). Cap at this and
 * show "+ N more" until the target's disclosures narrow the field.
 */
const MAX_RENDERED_CANDIDATES = 200;

const USE_REAL = (import.meta.env.VITE_USE_REAL_BACKEND as string | undefined) === "1";

interface Props {
  targetId: string | null;
  anonymity: AnonymityDto | null;
  /** Address of the hunter (= "me"); used as the eliminator on a successful snipe. */
  meAddress: string;
  /** Leaderboard-derived stats for the target row (null until first poll). */
  targetStats: TargetStats | null;
  /**
   * Preview mode: target stats + candidate cloud render, but candidates aren't
   * clickable and a banner prompts the visitor to connect a wallet first.
   * Used by "/" when no wallet is connected.
   */
  readOnly?: boolean;
}

type HuntState =
  | { kind: "idle" }
  | { kind: "identifying"; address: string; deadline: number }
  | { kind: "miss"; address: string }
  | { kind: "hit"; address: string };

export function Hunt({ targetId, anonymity, meAddress, targetStats, readOnly = false }: Props) {
  const [state, setState] = useState<HuntState>({ kind: "idle" });

  // Reset hunting state when the target changes.
  useEffect(() => {
    setState({ kind: "idle" });
  }, [targetId]);

  const candidates = anonymity?.candidates ?? [];

  const onPick = (address: string) => {
    if (readOnly) return; // identification requires a connected wallet
    if (state.kind === "identifying") return;
    // 10–12s variable to match the spec's pacing.
    const ms = 10000 + Math.floor(Math.random() * 2000);
    setState({ kind: "identifying", address, deadline: Date.now() + ms });
    setTimeout(() => {
      let hit: boolean;
      if (USE_REAL) {
        // TODO (real mode): replace with the on-chain Poseidon check — call a
        // backend endpoint or compute Poseidon([address]) in-browser and
        // compare to targetId. For now, approximate via the operator's filter:
        // if the candidate set is already one, that candidate is the answer.
        hit = anonymity?.candidate_count === 1 && candidates[0] === address;
      } else {
        // Mock mode: ground truth is in the store.
        hit = targetId ? mockStore.tryIdentify(targetId, address) : false;
      }
      setState(hit ? { kind: "hit", address } : { kind: "miss", address });
    }, ms);
  };

  const onSnipe = () => {
    if (state.kind !== "hit" || !targetId) return;
    if (USE_REAL) {
      // TODO: send `identify_player(claimed_address, player_id)` on-chain via
      // get-starknet (plain invoke, no SNIP-36 proof needed).
      alert(`TODO (real mode): snipe ${state.address}\nplayer_id ${targetId}`);
      return;
    }
    mockStore.eliminateByIdentify(targetId, meAddress);
    // Reset so the post-elimination state (target gone from leaderboard) is
    // visible without the "You got them!" panel sticking around.
    setState({ kind: "idle" });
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
      <header className="mb-4 flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-ink text-sm uppercase tracking-widest">Hunt</h2>
          <p className="text-muted text-xs mt-1 font-mono">
            target player_id <span className="text-ink">{abbrev(targetId, 8, 6)}</span>
          </p>
          {targetStats && (
            <ul className="text-muted text-xs mt-2 space-y-0.5">
              <li>
                Disclosed{" "}
                <span className="text-ink font-mono tabular-nums">{targetStats.disclosedCount}</span>{" "}
                digit{targetStats.disclosedCount === 1 ? "" : "s"}
              </li>
              <li>
                Leaderboard rank{" "}
                <span className="text-ink font-mono tabular-nums">{targetStats.rank}</span>
              </li>
              <li>
                Points per minute{" "}
                <span className="text-ink font-mono tabular-nums">{fmtNum(targetStats.perMin)}</span>
              </li>
            </ul>
          )}
        </div>
        <div className="text-right">
          <div className="text-muted text-xs uppercase tracking-widest">candidates</div>
          <div className="text-2xl font-mono text-ink tabular-nums">
            {anonymity?.candidate_count ?? "—"}
          </div>
        </div>
      </header>

      {readOnly && (
        <div className="mb-3 px-3 py-2 bg-accent/10 border border-accent/30 rounded text-accent text-xs uppercase tracking-widest text-center">
          Connect a wallet to identify candidates
        </div>
      )}

      {state.kind === "identifying" && (
        <Identifying address={state.address} deadline={state.deadline} />
      )}
      {state.kind === "miss" && (
        <ResultMiss address={state.address} onTryAgain={() => setState({ kind: "idle" })} />
      )}
      {state.kind === "hit" && (
        <ResultHit address={state.address} onSnipe={onSnipe} />
      )}

      {state.kind === "idle" && (
        <Cloud
          candidates={candidates}
          disclosures={anonymity?.disclosures ?? []}
          onPick={onPick}
          readOnly={readOnly}
        />
      )}
    </section>
  );
}

function Cloud({
  candidates,
  disclosures,
  onPick,
  readOnly,
}: {
  candidates: string[];
  disclosures: [number, number][];
  onPick: (a: string) => void;
  readOnly: boolean;
}) {
  const disclosedPositions = useMemo(
    () => new Set(disclosures.map(([p]) => p)),
    [disclosures],
  );

  if (candidates.length === 0) {
    return (
      <p className="text-muted text-sm italic">
        No candidates. (Roster not published yet, or no addresses match this player's
        disclosures.)
      </p>
    );
  }

  const shown = candidates.slice(0, MAX_RENDERED_CANDIDATES);
  const hidden = candidates.length - shown.length;

  return (
    <div className="flex flex-col gap-0.5 min-h-0 overflow-auto">
      {shown.map((addr) => (
        <AddressLine
          key={addr}
          address={addr}
          disclosedPositions={disclosedPositions}
          onClick={() => onPick(addr)}
          readOnly={readOnly}
        />
      ))}
      {hidden > 0 && (
        <p className="text-muted text-xs italic mt-2 px-2">
          + {hidden.toLocaleString()} more — narrow the candidates by waiting for further
          disclosures.
        </p>
      )}
    </div>
  );
}

function AddressLine({
  address,
  disclosedPositions,
  onClick,
  readOnly,
}: {
  address: string;
  disclosedPositions: Set<number>;
  onClick: () => void;
  readOnly: boolean;
}) {
  const nibs = addressNibbles(address);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={readOnly}
      className={
        "font-mono text-[11px] leading-tight px-2 py-0.5 rounded text-left whitespace-nowrap " +
        (readOnly
          ? "text-ink/60 cursor-not-allowed"
          : "text-ink/80 hover:bg-accent/10 hover:text-ink")
      }
      title={address}
    >
      <span className="text-muted">0x</span>
      {nibs.map((ch, i) => (
        <span
          key={i}
          className={
            disclosedPositions.has(i)
              ? "text-success bg-success/15 rounded-sm"
              : undefined
          }
        >
          {ch}
        </span>
      ))}
    </button>
  );
}

function Identifying({ address, deadline }: { address: string; deadline: number }) {
  // Re-render at ~4Hz so the displayed countdown stays accurate without
  // hammering the render loop. Math.ceil so we count "10, 9, 8, …, 1" rather
  // than displaying "0" for nearly a full second before the result lands.
  const nowSec = useNowTick(250);
  const remaining = Math.max(0, Math.ceil(deadline / 1000 - nowSec));
  return (
    <div className="flex flex-col items-center justify-center py-6 gap-3">
      <div className="relative w-16 h-16 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-accent border-t-transparent animate-spin"></div>
        <span className="relative font-mono text-xl text-ink tabular-nums">{remaining}</span>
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
