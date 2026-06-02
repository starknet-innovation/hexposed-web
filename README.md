# Hexposed Web

React + Vite + TypeScript + Tailwind frontend for the Hexposed game. Reads/writes
against the [`hexposed-backend`][backend].

> **V0 alignment.** In real-backend mode the full play loop — join, disclose,
> hunt, snipe — is wired against the live mainnet V0 deploy
> (`hexposed-contract` V0 section in that repo's README). Join uses the V0
> **wallet-in-proof** path: the wallet signs a SNIP-9 OutsideExecution that
> wraps `prove_join(secret)`, the backend's relayer broadcasts it, and the
> on-chain `player_owner` ends up being the user's wallet — not the relayer.
> The mock store implements the same V0 game shape (per-round cadence,
> threshold cadence, per-round roster) for offline UX work. The earlier
> "bounded-roster" off-chain anonymity layer is **legacy** — V0 binds wallet ↔
> player_id publicly on-chain via `PlayerJoined.owner`.

## Routes

Several rounds can be open at once, so the app is routed per round:

| Route | Renders |
|---|---|
| `/` | **Rounds index** — a marketing hero + round cards grouped *Live now* (top), *Open for registration*, then *Past rounds*. Each card links to its round. |
| `/:round` | The flow for that round's phase: **registration** (register / waiting-for-operator), **play** (the game grid below), or **ended** (final ranking, read-only). All reads/writes are round-scoped (`/v1/round/:n/*`, writes carry `round`). |
| `/operator` | V0 factory operator console (start round, **start game**, close round, operator set). "Start a new round" has an optional **auto-start datetime** + operator-token field: the round is created on-chain now (REGISTRATION), and the backend operator calls `start_play()` at that time (off-chain schedule via `POST /v1/admin/schedule-start`). |

The top bar shows the brand on its own line and one clickable line per **open**
round — `Round N` (→ `/N`) · status (`● Registration` / `● Game live now`) ·
`Players X/Y` in play (X alive / Y registered) · live threshold. Registrations
are persisted per **(wallet, round)** so a player can hold one in every round
they've joined; disconnecting returns to `/`.

## Layout (a round's play view)

```
┌────────────────────────────────┬────────────┐
│  PlayerInfo (you)              │            │
│  full address grid, score,     │ Leaderboard│
│  disclosure preview            │ player_id  │
├────────────────────────────────┤ + wallet   │
│  Hunt (opponents)              │            │
│  player_id + candidate cloud   │            │
│  identifying animation         │            │
└────────────────────────────────┴────────────┘
```

## Dev

By default the frontend runs in **mock mode** — an entirely in-browser game
with 5 simulated players, no backend or on-chain interaction. Use this to
experiment with the UX:

```bash
npm install
npm run dev    # http://127.0.0.1:5173
```

A top admin bar lets you impersonate any of the five players, advance the
disclosure threshold (auto-eliminates anyone below it), and reset the whole
simulation to zero.

To talk to the **real backend** instead (against the live mainnet contract),
set `VITE_USE_REAL_BACKEND=1`. This single flag switches the `api` client
(`src/lib/api.ts`) from the in-browser mock to the real backend, reached through
the Vite dev-server `/v1` proxy:

```bash
VITE_USE_REAL_BACKEND=1 npm run dev
```

```bash
# In one shell — backend on :8080 against the V0 mainnet round 1 game
cd ../hexposed-backend
HEXPOSED_CONTRACT=0x072c4a1eda8a1f928733e5f353fb993829ebdfceee47d0f6f5a44448ffe2408e \
STARKNET_RPC_URL=<your mainnet RPC, e.g. https://starknet-mainnet.g.alchemy.com/...> \
STARKSCAN_API_KEY=mzk_live_… STARKSCAN_BASE_URL=…/api/v1 STARKSCAN_CHAIN=SN_MAIN \
CHAIN_ID=0x534e5f4d41494e CHAIN_NAME=SN_MAIN \
INDEXER_START_BLOCK=<round_1_deploy_block> \
PROVER_BASE_URL=https://epnpepugz5.eu-west-3.awsapprunner.com PROVER_API_KEY=snip36_… \
OPERATOR_TOKEN=devtoken BIND_ADDR=127.0.0.1:8080 cargo run
```

`VITE_DEV_BACKEND` overrides the Vite proxy target if your backend isn't on
`127.0.0.1:8080`.

## Status

**Mock mode (default):** entirely in-browser. Fully playable:
- 5 simulated players (Alice/Bob/Carol/Dave/Eve) with starting disclosures and
  scores accumulating live.
- The admin bar (top) impersonates any of them, advances the threshold
  (auto-eliminates below), or resets the world.
- Disclose, hunt, and snipe all mutate the in-memory store so the simulation
  visibly evolves: scores rebase on flush, anonymity sets shrink, eliminated
  players freeze. See `src/mock/`.

**Real-backend mode (`VITE_USE_REAL_BACKEND=1`):** the **full play loop** —
join, disclose, hunt, snipe — is wired live against the mainnet V0 round via
the backend. Reads (`/v1/leaderboard`, `/v1/player/:id`, `/v1/anonymity/:id`,
`/v1/factory`) are issued with `fetch(..., { cache: "no-store" })` so polled
state (leaderboard / player / anonymity) refreshes live rather than being
served from the browser's HTTP cache. Sortable leaderboard, real-time
client-side score ticking, disclosure preview, and the live `threshold`
(sourced from the contract's `current_threshold`) in the top bar all work.
`me.player_id` is `poseidon([secret])` (`computePlayerId`), and the player
being hunted has its candidate cloud read from `/v1/anonymity/:id`.

**Join → on-chain (wallet-in-proof).** Clicking *Register* in real-backend mode:

1. The FE generates a uniform **random 251-bit secret** locally and computes
   `player_id = poseidon([secret])`.
2. It builds a **SNIP-9 OutsideExecution typed-data** (v2 / SNIP-12 rev 1) whose
   only inner call is `game.prove_join(secret)`, with the relayer as the
   authorized `caller`. The typed data is built via starknet.js's canonical
   `outsideExecution.getTypedData` so it's byte-identical to what Argent/Braavos
   pre-validate (`src/lib/snip9.ts`).
3. The wallet signs it (off-chain, no gas). The FE POSTs
   `{wallet, outside_execution, signature}` to `POST /v1/join`; the backend wraps
   it in a relayer outer invoke, runs the SNIP-36 prove + submit cycle, and
   inside the wallet's `__execute_from_outside_v3` the inner `prove_join` sees
   `get_caller_address() == user_wallet` — so the proof commits the **user's
   wallet** as `player_owner`. Returns `{player_id, tx_hash}`.
4. The secret is persisted to `localStorage` immediately (with a
   `confirmed: false` flag) so a tab close / network hiccup mid-flight doesn't
   lose the disclose key — but the disclosure screen is **not** shown until the
   join confirms on-chain.
5. The register flow is a state machine: `idle → signing → "proving
   registration…" (joining) → "confirming on-chain…" (confirming) → ready`,
   gated on polling `/v1/tx/:hash` to (pre)confirmation (PRE_CONFIRMED /
   ACCEPTED_ON_L2 / L1). Only once the join is confirmed does the stored entry
   flip to `confirmed: true` and the UI advance to the grid. A reverted join
   surfaces the contract's assert string; a **"start over"** escape exists for
   the never-confirming case. On reload, an unconfirmed stored entry re-verifies
   on-chain before showing the grid (`useRegistration.ts`, `persistence.ts`).

**Disclose → on-chain.** The *Disclose N digits* button POSTs the secret +
selected positions to `POST /v1/disclose`; the backend proves `prove_disclose`
and submits `disclose_digits`. The UI shows "Proving disclosure…" → "Confirming
on-chain…" with a Voyager tx link, polls `/v1/tx/:hash` to (pre)confirmation,
then clears the selection and lets polling refresh the grid (disclosed digits
turn red, score ticks up).

**Hunt + snipe → on-chain.** Clicking a candidate in the cloud runs the **exact
on-chain preimage check locally** — `computePlayerId(candidate) === targetId` —
so a miss never wastes a transaction. A hit shows *Snipe them*, which calls
`POST /v1/identify` (relayer-submitted `identify_player(claimed_secret, target)`,
no proof), polls the tx to confirmation, and the target is eliminated (the
leaderboard poll reflects it). An already-eliminated target shows "That address
has been taken out" and can't be re-sniped.

**Read-only mode.** If a connected wallet matches a joined player's `owner` on
the leaderboard but this browser holds no secret for them, the grid renders in
read-only mode — you can watch your score and threshold pressure but can't
disclose this round.

## Build

```
npm run build   # tsc -b && vite build → dist/
```

[backend]: ../hexposed-backend
