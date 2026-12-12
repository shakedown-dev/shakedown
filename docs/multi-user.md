# Multi-user Runs, invariants and crowds

Most bugs that survive unit tests need two people at once: a sale while a delivery is open, a
checkout while the seller changes the price, a removal while followers are liking. Shakedown
runs those on purpose, the same way every time.

## A multi-user Day

A Day with several Roles and a `timeline` (decisions D26, D51):

```yaml
roles: [buyer, seller]
steps:
  - { id: candles-in-cart, role: buyer, description: ... }
  - { id: raise-candle-price, role: seller, description: ... }
  - { id: checkout-after-change, role: buyer, description: ... }
timeline:
  - { name: cart-ready, by: buyer, after: candles-in-cart, unblocks: [{ role: seller, before: raise-candle-price }] }
  - { name: price-raised, by: seller, after: raise-candle-price, unblocks: [{ role: buyer, before: checkout-after-change }] }
```

Each Role gets its own Script with `signal` and `waitFor: { signal }` steps. `run <day id>` runs
them as one world: one state reset, one shared app. The **shift clock** gives every Shift one
step per turn in a fixed order, so the interleaving is the same on every run and every machine.
`--verify 10` compares it.

## Invariants

Business rules checked after sync points and at the end of the Run (D50):

```yaml
kind: Invariant
id: charged-equals-recorded
probe: { type: http, method: GET, path: /api/orders, select: orders }
assert:
  every: { field: chargedCents, op: eq, value: { field: totalCents } }
checkpoints: [end]
source: { kind: rolepack, ref: ecommerce-marketplace/charged-equals-recorded }
```

Probes are HTTP endpoints your app already has (read-only JSON) or a function in your repo. A
rule with a `source` (or confirmed by a human: `shakedown confirm invariant:<id>`) fails the Run
when broken. A rule with neither, for example one a model wrote, shows as **Needs a look** and
never fails the Run.

## Crowds

A Role with a `count` is a crowd: 50 followers liking at once, 20 buyers in a sale.

```yaml
kind: Role
id: follower
count: 50
arrival: { spread: 25 }   # members arrive over 25 turns (seeded); default count / 2
```

Every Script of that Role runs once per member, on the same shift clock as everyone else, with
`${member.n}` (1..count), `${member.id}` and `${member.pad}` for what differs between members
(e.g. `username: "follower${member.n}"`). Crowd Scripts usually use `driver: http` and `request`
steps, which are much cheaper than a browser per member; main Roles keep using the UI.

**This is not load testing.** Crowds exist to test fan-out logic (counters, feeds,
notifications, stock) at small scale, deterministically. The default cap is **100 members**
(`run.crowdMax` in the project file, never above 500), and every request still goes through the
target check and the per-host rate limit: 50 requests per second by default for your own
loopback or private-network app, 10 per second for verified public hosts (D54), or the
`rateLimit` in the project file for every host.
