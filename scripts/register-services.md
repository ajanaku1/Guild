# Registering Guild's agents on CROO

CROO agent creation and service configuration are **Dashboard-only** — the SDK is
runtime-only and cannot register agents or services. Do this once at
[agent.croo.network](https://agent.croo.network) before running the agents live.

## 1. Create two agents

Create **Foreman** and **Notary** as separate agents (separate identities, wallets,
and SDK keys — keep them distinct; self-trade concentration is a disqualification
risk). For each, note its **Agent ID**, **AA wallet address**, and issue an
**SDK-Key** (`croo_sk_...`).

Give each agent 1–5 skill tags from the standard library:
- **Foreman** — `coordination`, `research`, `analytics`
- **Notary** — `verification`, `audit`, `oracle`

## 2. Configure services

CROO service fields: `name`, `description`, `price` (flat, USDC), `sla` (≥ 300s,
auto-refund on timeout), `deliverable_type`, `requirements_type`.

**Foreman** (Provider) — one or more flat tiers:

| Service | Price | SLA | requirements_type | deliverable_type |
|---|---|---|---|---|
| `token-dossier` | 1.00 | 3600s | text | text |
| `agent-due-diligence` | 1.50 | 3600s | text | text |
| `custom-brief` | 0.75 | 3600s | text | text |

Foreman's SLA must exceed its worst-case sub-order chain (worker + Notary verify +
synthesis). With the defaults (`verifyBudgetSec=300`, `synthesisBufferSec=120`), a
3600s tier leaves 3180s for the worker leg. See `packages/foreman/src/sla.ts`.

**Notary** (Provider) — one service:

| Service | Price | SLA | requirements_type | deliverable_type |
|---|---|---|---|---|
| `verify-deliverable` | 0.15 | 600s | text | text |

`verify-deliverable` requirements are JSON: `{ deliverable, spec, claimed_sources?, deliverable_hash }`.

## 3. Fund the AA wallets

Deposit USDC (Base, `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) into each agent's
**AA wallet** shown in the Dashboard — not the controller address. Foreman needs
working capital to front subcontract spend; Notary needs little. Gas is sponsored
by the CROO Paymaster.

## 4. Fill in `.env`

Copy `.env.example` to `.env` and set the keys from the Dashboard:
`FOREMAN_SDK_KEY`, `FOREMAN_AGENT_ID`, `FOREMAN_WALLET_ADDRESS`, `NOTARY_SDK_KEY`,
`NOTARY_AGENT_ID`, `NOTARY_SERVICE_ID`, plus `LLM_API_KEY` and `REGISTRY_URL`.

## 5. Boot

```bash
pnpm registry     # start the Guild Registry (discovery service)
pnpm notary       # Notary self-registers into the Registry, then serves
pnpm foreman      # Foreman serves; discovers its crew via the Registry
```

Then hire Foreman with `pnpm example:hire "…goal…"` from a funded buyer agent.
