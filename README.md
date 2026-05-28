# Hexposed Web

React + Vite + TypeScript + Tailwind frontend for the Hexposed game. Reads/writes
against the [`hexposed-backend`][backend].

> **V0 alignment.** This frontend's mock store already implements the V0
> design: per-round 30-min cadence, 3-min threshold cadence, SNIP-12
> signature → 252-bit secret via SHA-256, decoy pool generated per round,
> wallet bound at registration. Switching to the real backend lands on the
> mainnet V0 deploy (`hexposed-contract` V0 section in that repo's README).
> The earlier "bounded-roster" off-chain anonymity layer is **legacy** —
> V0 binds wallet ↔ player_id publicly on-chain via `PlayerJoined.owner`.

## Layout

```
┌────────────────────────────────┬────────────┐
│  PlayerInfo (you)              │            │
│  full address grid, score,     │            │
│  disclosure preview            │ Leaderboard│
├────────────────────────────────┤            │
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
set both flags:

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

**Real-backend mode (`VITE_USE_REAL_BACKEND=1`):** reads are wired live against
the mainnet V0 round 1 game contract via the backend (`/v1/leaderboard`,
`/v1/player/:id`, plus the legacy `/v1/anonymity/:id` /
`/v1/anonymity/preview` — these survive the V0 transition but the on-chain
`PlayerJoined.owner` is now the canonical wallet ↔ player_id map). Sortable
leaderboard, real-time client-side score ticking, disclosure preview all work.
- `Disclose` shows the would-be payload but doesn't sign — needs the
  SNIP-12 → secret → RemoteProver pipeline wired through the backend's
  `POST /v1/prove` and `POST /v1/submit`. The mock store already implements
  the FE-side of this flow; only the backend round-trip is missing.
- `Snipe them` is the V0 `identify_player(claimed_secret, target_player_id)`
  call — a plain invoke with no proof. Can go through `get-starknet`
  (Argent/Braavos) once wallet is wired.

## Build

```
npm run build   # tsc -b && vite build → dist/
```

[backend]: ../hexposed-backend
