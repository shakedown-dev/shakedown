# CLAUDE.md

Guidance for AI coding agents (and humans) working in this repository.

## What Shakedown is

Your coding agent ships the feature; Shakedown proves it works for real users, before you
merge. It runs a realistic day of real users on your app, the same way every time, and
tells you what broke and how much it matters. Several **Roles** run **Scripts** at once on
shared state; business-rule **Invariants** are checked along the way; every **Finding** has
evidence. AI helps *write* scenarios and *explain* failures. A deterministic engine *runs*
them and decides pass/fail.

This is the public, Apache-2.0 open-source core (`shakedown-dev/shakedown`). Keep everything
here suitable for open source: no cloud, billing or proprietary code.

## The determinism rule (non-negotiable)

**No LLM in the run loop.** Pass/fail always comes from the deterministic engine.

- `spec`, `core`, `drivers`, `runner`, `invariants`, `report`, `export` and `select` must never
  import or depend on `models` or any AI package (`discovery`, `planner`, `compiler`,
  `recorder`, `triage`, `healer`), `perception`, or any LLM SDK. Not directly, not
  transitively.
- `perception` is for AI-side packages that look at screens (`discovery`, `compiler`, `healer`,
  `recorder`) and the MCP tools (`mcp`) only. The Runner talks to drivers, never to perception.
- Enforced by `packages/core/test/boundaries.test.ts` (dependency graph + source imports)
  and by a Biome `noRestrictedImports` override in `biome.json`. Don't weaken either.
- AI output is either a file a human reviews (Product Map, Day, Script, Script patch) or an
  advisory note attached to a result (triage). Triage never flips pass/fail.
- Same Script + same seed + same build = same result. If a feature could make runs less
  repeatable, it is off by default. `shakedown run --verify N` must stay green.
- Watching never changes a result: event listeners get frozen copies and can't emit.
- Review gate by run mode (D30): `draft` (local default) runs unapproved files and labels
  every output "draft"; `ci` (default when `CI` is set) refuses them unless
  `--allow-unapproved`, which is recorded; `signoff` never runs them. Rejected files never
  run. The mode never comes from `shakedown.yaml`.

## Safe use guardrails (non-negotiable)

Shakedown is for apps you build or own. These are product behaviour, not settings:

- Targets allowed without verification: loopback, private-network IP literals,
  `*.local`, `*.internal`, and `targets.allowedHosts`. Decided on the literal host, never on
  what DNS resolves to.
- Any other host must prove ownership first: `https://<host>/.well-known/shakedown.txt`
  containing the project token, or a DNS TXT record `shakedown-verification=<token>` on the
  host or a parent domain. Cached per host with expiry. The check runs before any browser opens.
- Per-host rate limiting is on by default and shared across all Shifts in a Run: 50 requests/s
  for loopback, private-network and `*.local`/`*.internal` hosts (your own app), 10/s for verified
  public hosts (D54). `rateLimit` in the project file sets one limit for every host.
- Every browser context uses the user-agent `Shakedown/<version> (+https://github.com/shakedown-dev/shakedown)`.
- CAPTCHA or bot-challenge page → the Shift stops with a Finding.
- **Never add**: CAPTCHA solving, bot-detection bypass, fingerprint or user-agent spoofing,
  stealth plugins, or any way to skip host verification in hosted/cloud contexts. Don't add
  a flag that disables the target check for public hosts.
- No real credentials: test accounts come from seed data or config; secrets are redacted
  from evidence.

## Vocabulary

Use these words in code, schemas, CLI output and docs. Don't use "scene", "cast" or "persona".

| Term | Meaning |
|---|---|
| Product Map | What Discovery learned about the app (features, roles, routes, data model, tests) |
| Role | A kind of user with permissions, goals, habits |
| Day | A scenario in plain language; steps per Role; reviewed and approved by a human |
| Script | A Day compiled into exact replayable steps for one Role |
| Shift | One Role performing one Script (the unit of work) |
| Run | A full execution: many Shifts against shared state |
| Finding | An issue with evidence, severity and repro steps |
| Expectation | What must be true after a Day step, citing its source (code, test, docs, role-pack rule); uncited = unconfirmed (D40) |
| Needs a look | A failed check on an unconfirmed expectation: shown apart from Findings, never fails a Run, until a human confirms it |
| Test links | Existing unit/integration/E2E tests per step; empty = coverage gap |
| Sync point | A named point that orders Shifts deterministically: Day `timeline`, Script `signal` / `waitFor: { signal }` (D26) |

## Layout and package boundaries

```
apps/cli            `shakedown` command (commander)
apps/studio         local report + live view (server-rendered, SSE)
packages/spec       Zod schemas, YAML parser (file:line:field errors), JSON Schema export
packages/core       project loader, RunEventBus, guardrails, Findings, redaction
packages/drivers    driver interface + web adapter (Playwright); devices plug in later
packages/runner     deterministic engine over drivers: shifts, evidence, --verify
packages/invariants business-rule probes and assertion evaluation
packages/report     JSON / JUnit (HTML later)
packages/export     plain Playwright .spec.ts export (no Shakedown runtime needed)
packages/select     change-aware selection: git diff -> affected Days/Scripts, with reasons
packages/perception token-efficient screen views (AI side + mcp only) ┐
packages/discovery  scanners + discover brief + tools (no model calls)  │ AI side: may
packages/mcp        MCP server: briefs + tools for the user's agent     │ depend on
packages/models     built-in mode: API-key-only provider, cache, ledger │ deterministic
packages/planner    plan brief + tools (Days with test links and gaps)  │ packages,
packages/compiler   compile brief + tools (Scripts, diffs, replays)     │ never reverse
packages/rolepacks  role packs as data files (no code per pack)         │
packages/healer     healing brief + target-only Script patches after UI drift│
packages/recorder   records a Role in a browser: replay, teach, extend│
packages/live       live view model from read-only Run events (D53)    │
packages/triage     (stub)                                              ┘
packages/testlinks  static test-link candidates (deterministic)
examples/demo-pharmacy     ERP-style demo with planted bugs (PLANTED_BUGS.md + eval/answer-key.yaml)
examples/demo-marketplace  buyer/seller/admin demo; its spec folder is what the recorded session
                           produces (the eval copies the app without it: the zero-files case)
examples/demo-social       creator / crowd of followers / page admin / moderator; collision demo
packages/mcp/test/eval     recorded agent sessions replayed by the eval (no model, no key)
docs/decisions.md   architecture decision log
```

Dependencies point from AI packages to deterministic ones, never the other way.
`live` may only take a `RunEventSource` (read-only), never the bus itself.

## How AI works (agent-first, S10, D33)

Every AI step is a **brief** (spec `Brief`) plus deterministic **tools** (core
`ToolDefinition`). The user's coding agent reasons over MCP on its own subscription; Shakedown
validates and saves. No model calls in that mode. Built-in mode (`models`, API key only) runs
the same briefs; never support subscription or OAuth tokens. Tool output is compact, redacted
and measured (`.shakedown/agent-ledger.jsonl`).

## Commands

```sh
pnpm install
pnpm build                 # turbo: tsc for every package (+ JSON Schema export)
pnpm test                  # turbo: vitest in every package
pnpm typecheck
pnpm lint                  # biome check . + stray product names   (pnpm lint:fix to auto-fix)
pnpm rename-product --name "X" --slug x --scope @x   # rename the product (D38)
pnpm shakedown validate examples/demo-pharmacy/shakedown
pnpm shakedown run examples/demo-pharmacy/shakedown cashier-bulk-sale   # needs the demo app running
pnpm --filter @shakedown-dev/demo-pharmacy dev                          # demo app on :4310 (marketplace :4320, social :4330)
pnpm shakedown mcp --repo examples/demo-pharmacy                         # MCP server (stdio)
node apps/cli/dist/bin.js                    # in a repo: run Scripts (no AI) or explain options
node apps/cli/dist/bin.js build              # built-in mode (ANTHROPIC_API_KEY, API keys only)
node apps/cli/dist/bin.js studio --open      # report + multi-window live view on 127.0.0.1:4400
node apps/cli/dist/bin.js run <dir> <day> --live --open   # watch a Run live (same result as without)
pnpm --filter @shakedown-dev/drivers exec playwright install chromium    # once, for runner tests
node apps/cli/dist/bin.js run --affected [--base main]   # only what the git change can affect (D41)
node apps/cli/dist/bin.js record --role cashier          # record real use (S11, D49); then: recording replay <id>
node apps/cli/dist/bin.js baselines rebuild --from main  # healing baselines from another commit (D48)
node apps/cli/dist/bin.js approve|reject|confirm ...     # human review, recorded with the git user
pnpm bundle-cli && pnpm measure-cli          # publish-time single-package CLI, npx timing (D45)
node bench/run.mjs --replay                  # benchmark, Shakedown's side without a model (D46)
node scripts/prove-rename.mjs                # rename to a dummy name in a temp copy and test it
```

## Conventions

- TypeScript strict, ESM only (`module: nodenext`, `.js` in relative imports), no bundler
  (one exception: the publish-time CLI bundle, D45).
- **Product names come from `PRODUCT`** (`packages/spec/src/product.ts`, D38). Never hard-code
  the name, binary, config file, folders, env prefix or URLs in code; `pnpm lint` and
  `packages/core/test/product-names.test.ts` fail on strays. `pnpm rename-product` renames
  everything ("Shakedown" is a working name).
- Node >= 22.13 (24 recommended). pnpm 10. Biome for lint + format. Vitest for tests.
- Each package: `package.json`, `tsconfig.json` (typecheck, includes tests),
  `tsconfig.build.json` (emits `dist/`), `src/index.ts`, `README.md`, tests in `test/`.
- All packages are `"private": true` and scoped `@shakedown-dev/*` until the first release.
- Selectors: `data-testid` first, then ARIA role + accessible name. Never text-only.
- Money as integer cents; no floats.
- Ask before adding a dependency that isn't standard for this stack.
- No secrets in the repo; `.env.example` only.
- Small, logical commits. Add a changeset for user-visible changes.

## Decisions

**Record every architectural decision in `docs/decisions.md`**: number, date, decision, why,
and what was considered. If a change contradicts an existing decision, add a new entry that
supersedes it rather than editing history.
