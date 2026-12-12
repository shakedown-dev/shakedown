# demo-marketplace

A small marketplace for trying Shakedown on something other than back-office software. It has
**planted bugs** on purpose: see [PLANTED_BUGS.md](PLANTED_BUGS.md).

- Hono + server-rendered HTML, SQLite (`node:sqlite`) in memory, seeded the same way every time
- `data-testid` on everything Shakedown touches
- State reset hook: `POST /__reset` (set `DEMO_MARKETPLACE_ALLOW_RESET=0` to disable)
- Invariant probe: `GET /api/listings`

```sh
pnpm --filter @shakedown-dev/demo-marketplace dev
# http://127.0.0.1:4320
```

| Role | Username | Password | Can |
|---|---|---|---|
| buyer | `buyer1` | `demo-buyer` | browse, add to cart, check out |
| seller | `seller1` | `demo-seller` | list items, change prices and stock |
| admin | `admin1` | `demo-admin` | suspend listings |

These are synthetic demo accounts. Unlike demo-pharmacy, this app ships **no** Shakedown files:
it is the "zero hand-written files" test case.
