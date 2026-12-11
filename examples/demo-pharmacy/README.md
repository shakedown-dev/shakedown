# demo-pharmacy

A small bilingual (English/Arabic, with RTL) pharmacy app for trying Shakedown. It has
**planted bugs** on purpose: see [PLANTED_BUGS.md](PLANTED_BUGS.md).

- Hono + server-rendered HTML, no frontend build
- SQLite via Node's built-in `node:sqlite`, in memory, seeded the same way every time
- `data-testid` on everything Shakedown touches
- State reset hook: `POST /__reset` (on by default here; set `DEMO_PHARMACY_ALLOW_RESET=0` to disable)
- Invariant probe: `GET /api/stock`

## Run it

```sh
pnpm --filter @shakedown-dev/demo-pharmacy dev
# http://127.0.0.1:4310
```

| Role | Username | Password | Can |
|---|---|---|---|
| cashier | `cashier1` | `demo-cashier` | sell over-the-counter items, view stock |
| pharmacist | `pharma1` | `demo-pharmacist` | sell anything incl. prescription (Rx) items, view stock |
| stock_manager | `stock1` | `demo-stock` | receive deliveries, view stock |

These are synthetic demo accounts.

## Shakedown files

`shakedown/` holds the Project config, Roles, Days, Scripts and an Invariant:

```sh
pnpm shakedown validate examples/demo-pharmacy/shakedown
```
