// V0 operator console — `/operator` route. Wired to the backend's /v1/factory
// for reads and to the connected wallet's `account.execute` for writes
// (`start_new_round`, `add_operator`, `remove_operator`).
//
// Permission model mirrors the contract:
//   - Anyone may view the operator list and rounds.
//   - Only an address in the operator set may invoke the three write entry
//     points; the contract enforces this with `'Only operator'`. The UI
//     additionally disables write controls when the connected wallet is not
//     an operator, so the user gets immediate feedback instead of a revert.

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { WalletAccount } from "starknet";
import { useNowTick, usePolling } from "../hooks/usePolling";
import { useWallet } from "../hooks/useWallet";
import { api, type AutomationStatus, type FactoryInfo } from "../lib/api";
import { abbrev } from "../lib/hex";
import { signOperatorAuth } from "../lib/operatorAuth";

const POLL_MS = 5000;

/** Lowercase, strip leading zeros after 0x — matches what the backend serves. */
function normalizeHex(h: string): string {
  const lower = h.trim().toLowerCase();
  if (!lower.startsWith("0x")) return lower;
  const stripped = lower.slice(2).replace(/^0+/, "");
  return "0x" + (stripped.length === 0 ? "0" : stripped);
}

function isLikelyAddress(h: string): boolean {
  const s = h.trim();
  return /^0x[0-9a-fA-F]+$/.test(s) && s.length >= 3 && s.length <= 66;
}

interface InvokeState {
  busy: boolean;
  txHash: string | null;
  error: string | null;
}

const idleInvoke: InvokeState = { busy: false, txHash: null, error: null };

/** Wraps `account.execute` into our local state machine + error surface. */
async function invoke(
  account: WalletAccount,
  contract: string,
  entrypoint: string,
  calldata: string[],
): Promise<string> {
  // starknet.js's WalletAccount.execute on Argent/Braavos returns
  // { transaction_hash: string }.
  const res = (await account.execute({
    contractAddress: contract,
    entrypoint,
    calldata,
  })) as { transaction_hash: string };
  return res.transaction_hash;
}

export function OperatorConsole() {
  const wallet = useWallet();
  const { data: info, err: infoErr } = usePolling<FactoryInfo>(
    () => api.factory(),
    POLL_MS,
    [],
  );

  const connectedWallet = wallet.address ? normalizeHex(wallet.address) : null;
  const operators = info?.operators ?? [];
  const isOperator = connectedWallet
    ? operators.includes(connectedWallet)
    : false;
  const writesEnabled = isOperator && wallet.account !== null;

  return (
    <>
      <div className="bg-panel border-b border-edge px-4 py-2 flex items-center text-sm">
        <Link
          to="/"
          className="text-ink font-semibold tracking-widest uppercase hover:text-accent transition-colors"
          title="Back to game"
        >
          Hexposed
        </Link>
      </div>
      <main className="h-full overflow-auto px-6 py-10 flex justify-center">
        <div className="w-full max-w-3xl space-y-8">
        <Header
          info={info}
          infoErr={infoErr}
          connectedWallet={connectedWallet}
          isOperator={isOperator}
          walletBusy={wallet.busy}
          onConnect={wallet.connect}
          onDisconnect={wallet.disconnect}
        />

        <OperatorSet
          info={info}
          connectedWallet={connectedWallet}
          writesEnabled={writesEnabled}
          account={wallet.account}
        />

        <AutomationPanel
          account={wallet.account}
          isOperator={isOperator}
          connectedWallet={connectedWallet}
        />

        <RoundList
          info={info}
          writesEnabled={writesEnabled}
          account={wallet.account}
        />

        <StartRoundForm
          info={info}
          writesEnabled={writesEnabled}
          account={wallet.account}
        />
        </div>
      </main>
    </>
  );
}

// ── Header ──────────────────────────────────────────────────────────────────

interface HeaderProps {
  info: FactoryInfo | null;
  infoErr: string | null;
  connectedWallet: string | null;
  isOperator: boolean;
  walletBusy: boolean;
  onConnect: () => Promise<void>;
  onDisconnect: () => Promise<void>;
}

function Header({
  info,
  infoErr,
  connectedWallet,
  isOperator,
  walletBusy,
  onConnect,
  onDisconnect,
}: HeaderProps) {
  return (
    <header className="space-y-3">
      <h1 className="text-ink text-3xl font-semibold tracking-widest uppercase">
        Operator Console
      </h1>
      <p className="text-muted text-sm leading-relaxed">
        Manages the V0 <span className="text-ink">HexposedFactory</span>:
        spawn rounds, rotate the operator set. Writes hit the chain through
        your connected wallet (the backend is not involved). Reads come from
        the backend's <code className="text-ink">/v1/factory</code>.
      </p>

      <div className="bg-panel border border-edge rounded p-4 flex items-center justify-between gap-4">
        <div className="text-sm space-y-1">
          <div className="flex items-baseline gap-3">
            <span className="text-muted text-xs uppercase tracking-widest">Factory</span>
            <span className="text-ink font-mono text-xs" title={info?.address ?? ""}>
              {info ? abbrev(info.address) : "—"}
            </span>
          </div>
          <div className="flex items-baseline gap-3">
            <span className="text-muted text-xs uppercase tracking-widest">Wallet</span>
            {connectedWallet ? (
              <>
                <span className="text-ink font-mono text-xs" title={connectedWallet}>
                  {abbrev(connectedWallet)}
                </span>
                <span
                  className={
                    isOperator
                      ? "text-success text-xs font-mono uppercase tracking-widest"
                      : "text-warn text-xs font-mono uppercase tracking-widest"
                  }
                >
                  {isOperator ? "operator" : "read-only"}
                </span>
              </>
            ) : (
              <span className="text-muted text-xs italic">not connected</span>
            )}
          </div>
          {info?.as_of_block !== undefined && info?.as_of_block !== null && (
            <div className="text-muted text-xs">
              Indexed up to block {info.as_of_block}
              {info.synced ? "" : " (syncing…)"}
            </div>
          )}
        </div>

        <div>
          {connectedWallet ? (
            <button
              onClick={() => void onDisconnect()}
              disabled={walletBusy}
              className="px-4 py-2 bg-bg border border-edge text-ink rounded text-xs uppercase tracking-widest hover:border-muted disabled:opacity-50"
            >
              Disconnect
            </button>
          ) : (
            <button
              onClick={() => void onConnect()}
              disabled={walletBusy}
              className="px-4 py-2 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-50"
            >
              {walletBusy ? "connecting…" : "Connect wallet"}
            </button>
          )}
        </div>
      </div>

      {infoErr && (
        <p className="text-danger text-xs font-mono">/v1/factory: {infoErr}</p>
      )}
    </header>
  );
}

// ── Operator set ────────────────────────────────────────────────────────────

interface OperatorSetProps {
  info: FactoryInfo | null;
  connectedWallet: string | null;
  writesEnabled: boolean;
  account: WalletAccount | null;
}

function OperatorSet({ info, connectedWallet, writesEnabled, account }: OperatorSetProps) {
  const [addr, setAddr] = useState("");
  const [addState, setAddState] = useState<InvokeState>(idleInvoke);
  const [removeStates, setRemoveStates] = useState<Record<string, InvokeState>>({});

  const onAdd = useCallback(async () => {
    if (!account || !info) return;
    const target = normalizeHex(addr);
    if (!isLikelyAddress(target)) {
      setAddState({ busy: false, txHash: null, error: "Not a hex address." });
      return;
    }
    setAddState({ busy: true, txHash: null, error: null });
    try {
      const tx = await invoke(account, info.address, "add_operator", [target]);
      setAddState({ busy: false, txHash: tx, error: null });
      setAddr("");
    } catch (e) {
      setAddState({
        busy: false,
        txHash: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }, [account, info, addr]);

  const onRemove = useCallback(
    async (target: string) => {
      if (!account || !info) return;
      setRemoveStates((s) => ({ ...s, [target]: { busy: true, txHash: null, error: null } }));
      try {
        const tx = await invoke(account, info.address, "remove_operator", [target]);
        setRemoveStates((s) => ({ ...s, [target]: { busy: false, txHash: tx, error: null } }));
      } catch (e) {
        setRemoveStates((s) => ({
          ...s,
          [target]: {
            busy: false,
            txHash: null,
            error: e instanceof Error ? e.message : String(e),
          },
        }));
      }
    },
    [account, info],
  );

  return (
    <section className="bg-panel border border-edge rounded p-6 space-y-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-ink text-sm uppercase tracking-widest">
          Operators ({info?.operator_count ?? 0})
        </h2>
      </div>

      <ul className="text-sm space-y-2">
        {info?.operators.map((op) => {
          const isMe = connectedWallet === op;
          const rs = removeStates[op] ?? idleInvoke;
          const canRemove = writesEnabled && (info?.operator_count ?? 0) > 1;
          return (
            <li
              key={op}
              className="flex items-baseline justify-between gap-3 border border-edge rounded px-3 py-2"
            >
              <div className="flex items-baseline gap-3 min-w-0 flex-1">
                <span className="text-ink font-mono text-xs truncate" title={op}>
                  {op}
                </span>
                {isMe && (
                  <span className="text-accent text-xs uppercase tracking-widest">you</span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {rs.txHash && (
                  <a
                    href={`https://voyager.online/tx/${rs.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted text-xs font-mono"
                    title={rs.txHash}
                  >
                    {abbrev(rs.txHash)} ↗
                  </a>
                )}
                <button
                  onClick={() => void onRemove(op)}
                  disabled={!canRemove || rs.busy}
                  className="px-2 py-1 bg-danger/10 border border-danger/30 text-danger rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
                  title={
                    !writesEnabled
                      ? "Connect with an operator wallet to remove"
                      : (info?.operator_count ?? 0) <= 1
                        ? "Cannot remove the last operator"
                        : "Remove this operator"
                  }
                >
                  {rs.busy ? "…" : "Remove"}
                </button>
              </div>
            </li>
          );
        })}
        {info && info.operators.length === 0 && (
          <li className="text-muted text-xs italic">
            (Empty — the backend's HEXPOSED_INITIAL_OPERATOR seed may be missing,
            or no OperatorAdded events have been ingested yet.)
          </li>
        )}
      </ul>

      <div className="border-t border-edge pt-4 space-y-2">
        <label className="block text-muted text-xs uppercase tracking-widest">
          Add operator
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            placeholder="0x..."
            className="flex-1 bg-bg border border-edge rounded px-3 py-2 text-ink font-mono text-xs focus:outline-none focus:border-accent disabled:opacity-50"
            disabled={!writesEnabled || addState.busy}
          />
          <button
            onClick={() => void onAdd()}
            disabled={!writesEnabled || addState.busy || addr.trim() === ""}
            className="px-4 py-2 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
            title={!writesEnabled ? "Connect with an operator wallet to add" : "Add operator"}
          >
            {addState.busy ? "submitting…" : "Add"}
          </button>
        </div>
        {addState.txHash && (
          <p className="text-success text-xs font-mono">
            tx {abbrev(addState.txHash)} ↗{" "}
            <a
              href={`https://voyager.online/tx/${addState.txHash}`}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              voyager
            </a>
          </p>
        )}
        {addState.error && (
          <p className="text-danger text-xs font-mono">add_operator: {addState.error}</p>
        )}
      </div>
    </section>
  );
}

// ── Round list ──────────────────────────────────────────────────────────────

interface RoundListProps {
  info: FactoryInfo | null;
  writesEnabled: boolean;
  account: WalletAccount | null;
}

function RoundList({ info, writesEnabled, account }: RoundListProps) {
  const [closeStates, setCloseStates] = useState<Record<number, InvokeState>>({});
  const [startStates, setStartStates] = useState<Record<number, InvokeState>>({});

  const onStart = useCallback(
    async (round: number, gameAddr: string) => {
      if (!account) return;
      if (
        !window.confirm(
          `Start round ${round}?\n\nThis moves the game out of registration into play: it starts the threshold clock and generates the decoy roster. Players can still register while the threshold is 0, but they can now disclose and accrue points. This can't be undone.`,
        )
      ) {
        return;
      }
      setStartStates((s) => ({
        ...s,
        [round]: { busy: true, txHash: null, error: null },
      }));
      try {
        const tx = await invoke(account, gameAddr, "start_play", []);
        setStartStates((s) => ({
          ...s,
          [round]: { busy: false, txHash: tx, error: null },
        }));
      } catch (e) {
        setStartStates((s) => ({
          ...s,
          [round]: {
            busy: false,
            txHash: null,
            error: e instanceof Error ? e.message : String(e),
          },
        }));
      }
    },
    [account],
  );

  const onClose = useCallback(
    async (round: number, gameAddr: string) => {
      if (!account) return;
      if (
        !window.confirm(
          `Close round ${round}?\n\nThis flushes pending scores on every active player to the ERC20, then sets game_ended=true. The round can't be reopened.`,
        )
      ) {
        return;
      }
      setCloseStates((s) => ({
        ...s,
        [round]: { busy: true, txHash: null, error: null },
      }));
      try {
        const tx = await invoke(account, gameAddr, "close_round", []);
        setCloseStates((s) => ({
          ...s,
          [round]: { busy: false, txHash: tx, error: null },
        }));
      } catch (e) {
        setCloseStates((s) => ({
          ...s,
          [round]: {
            busy: false,
            txHash: null,
            error: e instanceof Error ? e.message : String(e),
          },
        }));
      }
    },
    [account],
  );

  return (
    <section className="bg-panel border border-edge rounded p-6 space-y-3">
      <h2 className="text-ink text-sm uppercase tracking-widest">
        Rounds ({info?.round_count ?? 0})
      </h2>
      <ul className="text-sm space-y-2">
        {info?.rounds.map((r) => {
          const cs = closeStates[r.round_number] ?? idleInvoke;
          const ss = startStates[r.round_number] ?? idleInvoke;
          const alreadyClosed = r.game_ended === true;
          // A round is in registration when it exists, hasn't started play, and
          // isn't closed. `play_started` is optional (older backends omit it) —
          // only treat as registration when explicitly false.
          const inRegistration = r.play_started === false && !alreadyClosed;
          return (
            <li
              key={r.round_number}
              className="border border-edge rounded px-3 py-2 space-y-1"
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="flex items-baseline gap-3">
                  <span className="text-ink font-mono">Round {r.round_number}</span>
                  {alreadyClosed ? (
                    <span className="text-muted text-xs uppercase tracking-widest">
                      closed
                    </span>
                  ) : inRegistration ? (
                    <span className="text-accent text-xs uppercase tracking-widest">
                      registration
                    </span>
                  ) : r.play_started ? (
                    <span className="text-success text-xs uppercase tracking-widest">
                      in play
                    </span>
                  ) : null}
                </div>
                <span className="text-muted text-xs font-mono tabular-nums">
                  {new Date(r.started_at * 1000)
                    .toISOString()
                    .replace("T", " ")
                    .slice(0, 19)}
                  Z
                </span>
              </div>
              <div className="text-xs font-mono text-muted truncate" title={r.game}>
                game {r.game}
              </div>
              <div className="text-xs font-mono text-muted truncate" title={r.points}>
                points {r.points}
              </div>
              <div className="text-xs font-mono">
                <span className="text-muted">status </span>
                {alreadyClosed ? (
                  <span className="text-muted">ended</span>
                ) : r.play_started === true ? (
                  <span className="text-success">started — in play</span>
                ) : r.play_started === false ? (
                  <span className="text-accent">not started — registration open</span>
                ) : (
                  <span className="text-muted">unknown</span>
                )}
              </div>
              {!alreadyClosed && r.play_started === false && r.scheduled_start_at && (
                <div className="text-xs font-mono text-accent">
                  auto-starts {new Date(r.scheduled_start_at * 1000).toLocaleString()}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                {ss.txHash && (
                  <a
                    href={`https://voyager.online/tx/${ss.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-success text-xs font-mono"
                    title={ss.txHash}
                  >
                    started: {abbrev(ss.txHash)} ↗
                  </a>
                )}
                {ss.error && (
                  <span className="text-danger text-xs font-mono" title={ss.error}>
                    {ss.error.length > 60 ? ss.error.slice(0, 60) + "…" : ss.error}
                  </span>
                )}
                {inRegistration && (
                  <button
                    onClick={() => void onStart(r.round_number, r.game)}
                    disabled={!writesEnabled || ss.busy}
                    className="px-3 py-1 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
                    title={
                      !writesEnabled
                        ? "Connect with an operator wallet to start the game"
                        : "Move this round from registration into play (starts the clock, generates the roster)"
                    }
                  >
                    {ss.busy ? "starting…" : "Start game"}
                  </button>
                )}
                {cs.txHash && (
                  <a
                    href={`https://voyager.online/tx/${cs.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-success text-xs font-mono"
                    title={cs.txHash}
                  >
                    closed: {abbrev(cs.txHash)} ↗
                  </a>
                )}
                {cs.error && (
                  <span className="text-danger text-xs font-mono" title={cs.error}>
                    {cs.error.length > 60 ? cs.error.slice(0, 60) + "…" : cs.error}
                  </span>
                )}
                <button
                  onClick={() => void onClose(r.round_number, r.game)}
                  disabled={!writesEnabled || cs.busy || alreadyClosed}
                  className="px-3 py-1 bg-danger/10 border border-danger/30 text-danger rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
                  title={
                    !writesEnabled
                      ? "Connect with an operator wallet to close"
                      : alreadyClosed
                        ? "Round is already closed"
                        : "End this round (flushes scores, sets game_ended)"
                  }
                >
                  {cs.busy ? "closing…" : "Close round"}
                </button>
              </div>
            </li>
          );
        })}
        {info && info.rounds.length === 0 && (
          <li className="text-muted text-xs italic">(No rounds spawned yet.)</li>
        )}
      </ul>
    </section>
  );
}

// ── Start new round form ────────────────────────────────────────────────────

interface StartRoundFormProps {
  info: FactoryInfo | null;
  writesEnabled: boolean;
  account: WalletAccount | null;
}

const OP_TOKEN_KEY = "hexposed.operator_token";

function StartRoundForm({ info, writesEnabled, account }: StartRoundFormProps) {
  const [epoch, setEpoch] = useState("1800");
  const [growth, setGrowth] = useState("1");
  const [k, setK] = useState("1");
  // Optional off-chain auto-start: a datetime-local string. When set, the
  // backend operator calls start_play() once it passes (no on-chain timer).
  const [startAt, setStartAt] = useState("");
  const [opToken, setOpToken] = useState(() => localStorage.getItem(OP_TOKEN_KEY) ?? "");
  const [state, setState] = useState<InvokeState>(idleInvoke);
  const [schedMsg, setSchedMsg] = useState<string | null>(null);

  const onTokenChange = (t: string) => {
    setOpToken(t);
    localStorage.setItem(OP_TOKEN_KEY, t);
  };

  const onSubmit = useCallback(async () => {
    if (!account || !info) return;
    const e = parseInt(epoch, 10);
    const g = parseInt(growth, 10);
    const kk = BigInt(k);
    if (!Number.isFinite(e) || e <= 0) {
      setState({ busy: false, txHash: null, error: "Epoch must be a positive integer." });
      return;
    }
    if (!Number.isFinite(g) || g < 0 || g > 63) {
      setState({ busy: false, txHash: null, error: "Growth must be 0..63." });
      return;
    }
    // The round about to be created gets the current round_count as its number.
    const newRound = info.round_count;
    setState({ busy: true, txHash: null, error: null });
    setSchedMsg(null);
    try {
      const tx = await invoke(account, info.address, "start_new_round", [
        e.toString(),
        g.toString(),
        kk.toString(),
      ]);
      setState({ busy: false, txHash: tx, error: null });

      // If an auto-start time was chosen, register it with the backend (the
      // round was deployed in REGISTRATION; the backend operator starts it when
      // the time passes). Nothing on-chain.
      if (startAt) {
        const ts = Math.floor(new Date(startAt).getTime() / 1000);
        if (!Number.isFinite(ts) || ts <= 0) {
          setSchedMsg("Invalid auto-start date — round created, no schedule set.");
        } else if (!opToken) {
          setSchedMsg("Round created, but set the operator token to schedule auto-start.");
        } else {
          try {
            await api.scheduleStart(newRound, ts, opToken);
            setSchedMsg(`Auto-start scheduled for round ${newRound} at ${new Date(ts * 1000).toLocaleString()}.`);
          } catch (e2) {
            setSchedMsg(`Round created, but scheduling failed: ${e2 instanceof Error ? e2.message : String(e2)}`);
          }
        }
      }
    } catch (err) {
      setState({
        busy: false,
        txHash: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, [account, info, epoch, growth, k, startAt, opToken]);

  return (
    <section className="bg-panel border border-edge rounded p-6 space-y-4">
      <h2 className="text-ink text-sm uppercase tracking-widest">Start a new round</h2>
      <div className="grid grid-cols-3 gap-3">
        <NumField
          label="Epoch (seconds)"
          value={epoch}
          onChange={setEpoch}
          disabled={!writesEnabled || state.busy}
        />
        <NumField
          label="Threshold growth/epoch"
          value={growth}
          onChange={setGrowth}
          disabled={!writesEnabled || state.busy}
        />
        <NumField
          label="K (points multiplier)"
          value={k}
          onChange={setK}
          disabled={!writesEnabled || state.busy}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="block text-muted text-xs uppercase tracking-widest">
            Auto-start at (optional)
          </span>
          <input
            type="datetime-local"
            value={startAt}
            onChange={(ev) => setStartAt(ev.target.value)}
            disabled={!writesEnabled || state.busy}
            className="w-full bg-bg border border-edge rounded px-3 py-2 text-ink font-mono text-sm focus:outline-none focus:border-accent disabled:opacity-50"
          />
          <span className="block text-muted text-[11px]">
            Round is created now; the backend starts it at this time. Leave blank to start manually.
          </span>
        </label>
        <label className="block space-y-1">
          <span className="block text-muted text-xs uppercase tracking-widest">
            Operator token
          </span>
          <input
            type="password"
            value={opToken}
            onChange={(ev) => onTokenChange(ev.target.value)}
            placeholder="OPERATOR_TOKEN"
            className="w-full bg-bg border border-edge rounded px-3 py-2 text-ink font-mono text-sm focus:outline-none focus:border-accent"
          />
          <span className="block text-muted text-[11px]">
            Backend admin token (only needed to schedule auto-start). Saved locally.
          </span>
        </label>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={() => void onSubmit()}
          disabled={!writesEnabled || state.busy}
          className="px-6 py-2 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
          title={!writesEnabled ? "Connect with an operator wallet to start a round" : ""}
        >
          {state.busy ? "submitting…" : "Start round"}
        </button>
        {state.txHash && (
          <span className="text-success text-xs font-mono">
            tx{" "}
            <a
              href={`https://voyager.online/tx/${state.txHash}`}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              {abbrev(state.txHash)} ↗
            </a>
          </span>
        )}
      </div>
      {state.error && (
        <p className="text-danger text-xs font-mono">start_new_round: {state.error}</p>
      )}
      {schedMsg && <p className="text-muted text-xs">{schedMsg}</p>}
    </section>
  );
}

// ── Automation panel ─────────────────────────────────────────────────────────
// Drives the repeating-games controller (backend src/automation.rs). All writes
// are off-chain, gated by the OPERATOR_TOKEN (the relayer — a factory operator —
// signs the on-chain create/start/close), so this panel needs only the token,
// not a connected operator wallet.

/** A datetime-local string (`YYYY-MM-DDThh:mm`) is interpreted as **UTC**. */
function utcInputToTs(s: string): number {
  if (!s) return 0;
  const ms = Date.parse(`${s}:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}
function tsToUtcInput(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
function fmtWhen(ts: number | null | undefined, nowSec: number): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const utc = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC`;
  const delta = ts - nowSec;
  const rel =
    delta >= 0
      ? `in ${fmtDur(delta)}`
      : `${fmtDur(-delta)} ago`;
  return `${utc} (${rel})`;
}
function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function AutomationPanel({
  account,
  isOperator,
  connectedWallet,
}: {
  account: WalletAccount | null;
  isOperator: boolean;
  connectedWallet: string | null;
}) {
  const { data: status } = usePolling<AutomationStatus>(() => api.automation(), POLL_MS, []);
  const nowSec = useNowTick(1000);

  // Template form — seeded once from the first status fetch, then user-owned so
  // polling doesn't clobber in-progress edits.
  const [epoch, setEpoch] = useState("300");
  const [growth, setGrowth] = useState("1");
  const [k, setK] = useState("1");
  const [play, setPlay] = useState("3600");
  const [anchor, setAnchor] = useState("");
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !status) return;
    seeded.current = true;
    setEpoch(String(status.template.epoch_duration_secs));
    setGrowth(String(status.template.growth));
    setK(status.template.k);
    setPlay(String(status.template.play_duration_secs));
    setAnchor(tsToUtcInput(status.anchor_ts || nowSec));
  }, [status, nowSec]);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Operators authorize by signing with their wallet (no shared token). The
  // wallet must be connected and in the on-chain operator set.
  const canAuthorize = account !== null && connectedWallet !== null && isOperator;

  const apply = useCallback(
    async (active: boolean) => {
      if (!account || !connectedWallet) return setMsg("Connect your operator wallet first.");
      if (!isOperator) return setMsg("This wallet isn't a factory operator.");
      const e = parseInt(epoch, 10);
      const g = parseInt(growth, 10);
      const pl = parseInt(play, 10);
      if (!Number.isFinite(e) || e <= 0) return setMsg("Epoch must be a positive integer.");
      if (!Number.isFinite(g) || g < 0 || g > 63) return setMsg("Growth must be 0..63.");
      if (!Number.isFinite(pl) || pl <= e)
        return setMsg("Play duration must be a positive integer greater than epoch.");
      let kk: string;
      try {
        kk = BigInt(k).toString();
      } catch {
        return setMsg("K must be an integer.");
      }
      setBusy(true);
      setMsg("Sign the authorization in your wallet…");
      try {
        const auth = await signOperatorAuth(account, connectedWallet, "automation:set");
        await api.setAutomation(
          {
            active,
            anchor_ts: utcInputToTs(anchor),
            template: { epoch_duration_secs: e, growth: g, k: kk, play_duration_secs: pl },
          },
          auth,
        );
        setMsg(
          active
            ? "Automation activated — first game will be created on the next tick."
            : "Automation deactivated — in-flight games will finish (draining).",
        );
      } catch (err) {
        setMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [account, connectedWallet, isOperator, epoch, growth, k, play, anchor],
  );

  const resume = useCallback(async () => {
    if (!account || !connectedWallet) return setMsg("Connect your operator wallet first.");
    if (!isOperator) return setMsg("This wallet isn't a factory operator.");
    setBusy(true);
    setMsg("Sign the authorization in your wallet…");
    try {
      const auth = await signOperatorAuth(account, connectedWallet, "automation:resume");
      await api.resumeAutomation(auth);
      setMsg("Resumed.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [account, connectedWallet, isOperator]);

  const active = status?.active ?? false;
  const draining = status?.draining ?? false;
  const paused = status?.paused ?? null;

  return (
    <section className="bg-panel border border-edge rounded p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-ink text-sm uppercase tracking-widest">Automation</h2>
        <div className="flex items-center gap-3">
          <span
            className={`text-xs uppercase tracking-widest font-semibold ${
              paused ? "text-danger" : active ? "text-success" : "text-muted"
            }`}
          >
            {paused ? "● paused" : active ? (draining ? "● draining" : "● on") : "○ off"}
          </span>
          <button
            onClick={() => void apply(!active)}
            disabled={busy || !canAuthorize}
            className="px-4 py-1.5 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
            title={!canAuthorize ? "Connect an operator wallet to control automation" : ""}
          >
            {busy ? "…" : active ? "Deactivate" : "Activate"}
          </button>
        </div>
      </div>

      <p className="text-muted text-[11px] leading-relaxed">
        Runs repeating games: one in play and one open for joins, on a fixed UTC
        cadence. A new game starts every <span className="text-ink">play duration</span>;
        the next opens one <span className="text-ink">epoch</span> after the current one
        starts. Parameter edits apply only to games created afterwards.
      </p>

      {paused && (
        <div className="bg-danger/10 border border-danger rounded p-3 space-y-2">
          <p className="text-danger text-xs font-mono">
            ⚠ paused: {paused.action}
            {paused.round != null ? ` (round ${paused.round})` : ""} failed ×{paused.attempts} — {paused.error}
          </p>
          <button
            onClick={() => void resume()}
            disabled={busy || !canAuthorize}
            className="px-4 py-1.5 bg-danger/20 hover:bg-danger/30 border border-danger text-danger rounded text-xs uppercase tracking-widest disabled:opacity-30"
          >
            Resume
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <NumField label="Epoch (s)" value={epoch} onChange={setEpoch} disabled={busy} />
        <NumField label="Threshold growth/epoch" value={growth} onChange={setGrowth} disabled={busy} />
        <NumField label="K (multiplier)" value={k} onChange={setK} disabled={busy} />
        <NumField label="Play duration (s)" value={play} onChange={setPlay} disabled={busy} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="block text-muted text-xs uppercase tracking-widest">Anchor (UTC)</span>
          <input
            type="datetime-local"
            value={anchor}
            onChange={(ev) => setAnchor(ev.target.value)}
            disabled={busy}
            className="w-full bg-bg border border-edge rounded px-3 py-2 text-ink font-mono text-sm focus:outline-none focus:border-accent disabled:opacity-50"
          />
          <span className="block text-muted text-[11px]">
            Start times land on this grid (interpreted as UTC).
          </span>
        </label>
        <div className="space-y-1">
          <span className="block text-muted text-xs uppercase tracking-widest">Authorize as</span>
          <div className="bg-bg border border-edge rounded px-3 py-2 text-sm font-mono">
            {connectedWallet ? (
              isOperator ? (
                <span className="text-success">operator {abbrev(connectedWallet)} ✓</span>
              ) : (
                <span className="text-danger">{abbrev(connectedWallet)} — not an operator</span>
              )
            ) : (
              <span className="text-muted">no wallet connected</span>
            )}
          </div>
          <span className="block text-muted text-[11px]">
            Each action is authorized by a signature from your operator wallet — no token.
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={() => void apply(active)}
          disabled={busy || !canAuthorize}
          className="px-5 py-2 bg-panel hover:bg-edge/40 border border-edge text-ink rounded text-xs uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
          title="Save the template (applies to games created from now on)"
        >
          {busy ? "saving…" : "Save parameters"}
        </button>
        {msg && <span className="text-muted text-xs">{msg}</span>}
      </div>

      {/* Live status */}
      {status && (active || draining || status.games.length > 0) && (
        <div className="border-t border-edge pt-4 space-y-2 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-1 gap-x-4 font-mono">
            <StatRow label="Running" value={status.current != null ? `round ${status.current}` : "—"} />
            <StatRow label="Open for joins" value={status.open != null ? `round ${status.open}` : "—"} />
            <StatRow
              label="Next start"
              value={
                status.next_actions.next_start
                  ? `R${status.next_actions.next_start.round} · ${fmtWhen(status.next_actions.next_start.ts, nowSec)}`
                  : "—"
              }
            />
            <StatRow
              label="Next close"
              value={
                status.next_actions.next_close
                  ? `R${status.next_actions.next_close.round} · ${fmtWhen(status.next_actions.next_close.ts, nowSec)}`
                  : "—"
              }
            />
            <StatRow label="Next open" value={fmtWhen(status.next_actions.next_create_ts, nowSec)} />
          </div>

          {status.upcoming.length > 0 && (
            <div className="text-muted">
              <span className="uppercase tracking-widest text-[11px]">Upcoming starts: </span>
              <span className="font-mono">
                {status.upcoming.map((u) => fmtWhen(u.start_ts, nowSec)).join(" · ")}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-muted text-[11px] uppercase tracking-widest">{label}</span>
      <span className="text-ink">{value}</span>
    </div>
  );
}

function NumField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-muted text-xs uppercase tracking-widest">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        inputMode="numeric"
        className="w-full bg-bg border border-edge rounded px-3 py-2 text-ink font-mono text-sm tabular-nums focus:outline-none focus:border-accent disabled:opacity-50"
      />
    </label>
  );
}
