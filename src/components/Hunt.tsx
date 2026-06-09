import { useEffect, useMemo, useState } from "react";
import type { WalletAccount } from "starknet";
import { api } from "../lib/api";
import type { AnonymityDto } from "../lib/api";
import { abbrev, addressNibbles, fmtNum } from "../lib/hex";
import { computePlayerId } from "../lib/poseidon";
import { useNowTick } from "../hooks/usePolling";
import { mockStore } from "../mock/store";

/** Poll a snipe tx until it (pre)confirms or reverts. */
async function pollTx(hash: string): Promise<{ reverted: boolean; reason: string | null }> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const s = await api.txStatus(hash);
      if (s.reverted) return { reverted: true, reason: s.failure_reason };
      if (s.confirmed) return { reverted: false, reason: null };
    } catch {
      // transient — keep polling
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { reverted: false, reason: null };
}

/** Distil a contract revert reason to its felt-encoded assert string. */
function shortReason(reason: string | null): string {
  if (!reason) return "unknown reason";
  const m = reason.match(/'([^']+)'/);
  return m ? m[1] : reason.split("\n")[0].slice(0, 120);
}

/** Felt equality regardless of hex padding / case. */
function eqFelt(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a.toLowerCase() === b.toLowerCase();
  }
}

/** Stats for the target row in the leaderboard, computed in App. */
export interface TargetStats {
  disclosedCount: number;
  /** 1-based rank by descending points; matches the leaderboard's default order. */
  rank: number;
  /** Points/min at the target's current state (count² × k × 60). */
  perMin: bigint;
  /** True once the target has been identified/eliminated on-chain — hunting is
   * closed for them. */
  eliminated: boolean;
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
  /** Round being hunted in; passed through to the snipe so it targets the right
   * round's game. */
  round?: number;
  /** Connected wallet account — the snipe (`identify_player`) is broadcast from
   * the user's own wallet (permissionless, no proof), so it never touches our
   * relayer. Null when no wallet is connected. */
  account: WalletAccount | null;
  /** The hunted round's game contract (snipe target). */
  gameContract: string;
  /** The round's live disclosure threshold. A target whose disclosed_count is
   * below this can be knocked out permissionlessly via `eliminate_player`
   * (no secret needed) — surfaced as the "knock out" action. */
  threshold?: number;
}

type HuntState =
  | { kind: "idle" }
  | { kind: "identifying"; address: string; deadline: number }
  | { kind: "miss"; address: string }
  | { kind: "hit"; address: string }
  // Real on-chain snipe in flight (relayer submitting identify_player + confirm).
  | { kind: "sniping"; address: string; txHash?: string }
  // Permissionless threshold knockout (eliminate_player) in flight.
  | { kind: "knockout"; txHash?: string }
  | { kind: "error"; address: string; message: string };

export function Hunt({ targetId, anonymity, meAddress, targetStats, readOnly = false, account, gameContract, threshold }: Props) {
  const [state, setState] = useState<HuntState>({ kind: "idle" });

  // Reset hunting state when the target changes.
  useEffect(() => {
    setState({ kind: "idle" });
  }, [targetId]);

  const candidates = anonymity?.candidates ?? [];
  // Target already identified/eliminated on-chain — hunting is closed.
  const eliminated = targetStats?.eliminated ?? false;
  // Underdisclosed → can be knocked out permissionlessly via eliminate_player
  // (no secret needed). The threshold rises over time; 0 means nobody is below
  // it yet. Visible to ANYONE watching (incl. spectators / non-players) — the
  // contract is permissionless; acting just needs a connected wallet to
  // broadcast (a walletless viewer is prompted to connect on click).
  const belowThreshold =
    !eliminated &&
    threshold !== undefined &&
    threshold > 0 &&
    targetStats != null &&
    targetStats.disclosedCount < threshold;

  const onPick = (address: string) => {
    if (readOnly) return; // identification requires a connected wallet
    if (eliminated) return; // already taken out
    if (state.kind === "identifying") return;
    // 10–12s variable to match the spec's pacing.
    const ms = 10000 + Math.floor(Math.random() * 2000);
    setState({ kind: "identifying", address, deadline: Date.now() + ms });
    setTimeout(() => {
      let hit: boolean;
      if (USE_REAL) {
        // The exact on-chain check: identify succeeds iff
        // Poseidon([claimed_secret]) == target_player_id. Compute it locally so
        // a miss never wastes an on-chain snipe.
        hit = !!targetId && eqFelt(computePlayerId(address), targetId);
      } else {
        // Mock mode: ground truth is in the store.
        hit = targetId ? mockStore.tryIdentify(targetId, address) : false;
      }
      setState(hit ? { kind: "hit", address } : { kind: "miss", address });
    }, ms);
  };

  const onSnipe = () => {
    if (state.kind !== "hit" || !targetId) return;
    const address = state.address;

    if (!USE_REAL) {
      mockStore.eliminateByIdentify(targetId, meAddress);
      // Reset so the post-elimination state (target gone from leaderboard) is
      // visible without the "You got them!" panel sticking around.
      setState({ kind: "idle" });
      return;
    }

    // Real mode: the snipe is permissionless (no proof), so it's broadcast from
    // the user's OWN wallet — `identify_player(claimed_secret, target)` — never
    // touching our relayer. We poll the tx; the leaderboard poll reflects the
    // elimination.
    if (!account || !gameContract) {
      setState({ kind: "error", address, message: "Connect a wallet to snipe." });
      return;
    }
    setState({ kind: "sniping", address });
    void (async () => {
      try {
        const res = (await account.execute({
          contractAddress: gameContract,
          entrypoint: "identify_player",
          calldata: [address, targetId],
        })) as { transaction_hash: string };
        const txHash = res.transaction_hash;
        void api.poke(); // nudge the indexer so "taken out" shows fast
        setState({ kind: "sniping", address, txHash });
        const outcome = await pollTx(txHash);
        if (outcome.reverted) {
          setState({ kind: "error", address, message: `Snipe reverted on-chain: ${shortReason(outcome.reason)}.` });
          return;
        }
        setState({ kind: "idle" });
      } catch (e) {
        setState({ kind: "error", address, message: e instanceof Error ? e.message : String(e) });
      }
    })();
  };

  // Knock out an underdisclosed player via the permissionless eliminate_player
  // (no secret needed). Broadcast from the user's own wallet, like the snipe.
  const onKnockout = () => {
    if (!targetId || !belowThreshold) return;

    if (!USE_REAL) {
      mockStore.eliminateByIdentify(targetId, meAddress);
      setState({ kind: "idle" });
      return;
    }
    if (!account || !gameContract) {
      setState({ kind: "error", address: targetId, message: "Connect a wallet to knock out." });
      return;
    }
    setState({ kind: "knockout" });
    void (async () => {
      try {
        const res = (await account.execute({
          contractAddress: gameContract,
          entrypoint: "eliminate_player",
          calldata: [targetId],
        })) as { transaction_hash: string };
        const txHash = res.transaction_hash;
        void api.poke();
        setState({ kind: "knockout", txHash });
        const outcome = await pollTx(txHash);
        if (outcome.reverted) {
          setState({ kind: "error", address: targetId, message: `Knock-out reverted on-chain: ${shortReason(outcome.reason)}.` });
          return;
        }
        setState({ kind: "idle" });
      } catch (e) {
        setState({ kind: "error", address: targetId, message: e instanceof Error ? e.message : String(e) });
      }
    })();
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

      {eliminated ? (
        <div className="flex flex-col items-center justify-center py-10 gap-2">
          <div className="text-danger text-lg">That address has been taken out.</div>
          <div className="text-muted text-sm italic">
            This player is already eliminated — pick another target from the leaderboard.
          </div>
        </div>
      ) : (
        <>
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
          {state.kind === "hit" && <ResultHit address={state.address} onSnipe={onSnipe} />}
          {state.kind === "sniping" && <Sniping txHash={state.txHash} />}
          {state.kind === "knockout" && <KnockingOut txHash={state.txHash} />}
          {state.kind === "error" && (
            <div className="text-danger text-sm">
              {state.message}{" "}
              <button
                onClick={() => setState({ kind: "idle" })}
                className="ml-2 text-xs text-muted hover:text-ink underline underline-offset-2"
              >
                dismiss
              </button>
            </div>
          )}

          {state.kind === "idle" && (
            <>
              {belowThreshold && targetStats && (
                <KnockoutCta
                  disclosed={targetStats.disclosedCount}
                  threshold={threshold as number}
                  onKnockout={onKnockout}
                />
              )}
              <Cloud
                candidates={candidates}
                disclosures={anonymity?.disclosures ?? []}
                onPick={onPick}
                readOnly={readOnly}
              />
            </>
          )}
        </>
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

function Sniping({ txHash }: { txHash?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-6 gap-3">
      <div className="relative w-16 h-16 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-danger border-t-transparent animate-spin"></div>
      </div>
      <div className="text-ink uppercase tracking-widest text-sm">
        {txHash ? "Confirming snipe on-chain…" : "Submitting snipe…"}
      </div>
      {txHash && (
        <a
          href={`https://starkscan.co/tx/${txHash}`}
          target="_blank"
          rel="noreferrer"
          className="text-accent text-xs font-mono underline underline-offset-2 break-all"
        >
          {abbrev(txHash, 12, 8)}
        </a>
      )}
    </div>
  );
}

function KnockoutCta({
  disclosed,
  threshold,
  onKnockout,
}: {
  disclosed: number;
  threshold: number;
  onKnockout: () => void;
}) {
  return (
    <div className="mb-4 p-4 bg-danger/10 border border-danger/40 rounded space-y-2">
      <div className="text-danger text-sm uppercase tracking-widest">Below threshold</div>
      <p className="text-muted text-xs leading-relaxed">
        This player has disclosed{" "}
        <span className="text-ink font-mono tabular-nums">{disclosed}</span> digit
        {disclosed === 1 ? "" : "s"} — under the current threshold of{" "}
        <span className="text-ink font-mono tabular-nums">{threshold}</span>. They can be knocked
        out directly, no secret needed.
      </p>
      <button
        onClick={onKnockout}
        className="px-6 py-2 bg-danger/20 hover:bg-danger/30 border border-danger text-danger rounded font-medium uppercase tracking-widest text-sm"
      >
        Knock out
      </button>
    </div>
  );
}

function KnockingOut({ txHash }: { txHash?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-6 gap-3">
      <div className="relative w-16 h-16 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-danger border-t-transparent animate-spin"></div>
      </div>
      <div className="text-ink uppercase tracking-widest text-sm">
        {txHash ? "Confirming knock-out on-chain…" : "Submitting knock-out…"}
      </div>
      {txHash && (
        <a
          href={`https://starkscan.co/tx/${txHash}`}
          target="_blank"
          rel="noreferrer"
          className="text-accent text-xs font-mono underline underline-offset-2 break-all"
        >
          {abbrev(txHash, 12, 8)}
        </a>
      )}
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
