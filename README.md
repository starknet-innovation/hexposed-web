# Hexposed Web

React + Vite + TypeScript + Tailwind frontend for the Hexposed casual
(bounded-roster) game. Reads/writes against the [`hexposed-backend`][backend].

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

```bash
# In one shell — backend on :8080
cd ../hexposed-backend
HEXPOSED_CONTRACT=0x02093ce1…0b1e5 \
STARKNET_RPC_URL=https://api.cartridge.gg/x/starknet/mainnet \
STARKSCAN_API_KEY=mzk_live_… STARKSCAN_BASE_URL=…/api/v1 STARKSCAN_CHAIN=SN_MAIN \
INDEXER_START_BLOCK=10049267 \
PROVER_BASE_URL=http://localhost:9 PROVER_API_KEY=unused \
OPERATOR_TOKEN=devtoken BIND_ADDR=127.0.0.1:8080 cargo run

# In another shell — frontend on :5173, proxies /v1/* → backend :8080
npm install
npm run dev
```

`VITE_DEV_BACKEND` overrides the proxy target if your backend isn't on
`127.0.0.1:8080`.

## Status

**Reads**: live against the mainnet contract via the backend
(`/v1/leaderboard`, `/v1/player/:id`, `/v1/anonymity/:id`, `/v1/anonymity/preview`).
Sortable leaderboard, real-time client-side score ticking, disclosure preview
all wired.

**Writes**: stubbed.
- `Disclose` shows the would-be payload but doesn't sign — needs the burner-key
  + SNIP-36 in-browser signing story (open question).
- `Snipe them` shows the would-be `identify_player(claimed_address, player_id)`
  call but doesn't send — this one is just a plain invoke (no proof), so it can
  go through `get-starknet` (Argent/Braavos) once wallet is wired.

## Build

```
npm run build   # tsc -b && vite build → dist/
```

[backend]: ../hexposed-backend
