# Architecture decisions

Each entry: what was decided and why. Newer entries may supersede older ones; we don't
rewrite history. Add new decisions at the end.

## D1. TypeScript and Playwright

Shakedown is written in TypeScript on Node.js and drives browsers with Playwright.
Playwright is native to TypeScript, has the most reliable cross-browser automation, and the
agent/MCP ecosystem is strongest in this language, so contributors and integrations can
meet us where they already are.

## D2. Apache-2.0 license

Apache-2.0 includes an explicit patent grant and is widely accepted by companies, which
matters for a tool people run in CI and use as release evidence.

## D3. No LLM in the run loop

The engine that executes Scripts and decides pass/fail is deterministic and never calls a
language model. AI writes things humans review (Product Maps, Days, Scripts, patches) and
adds advisory notes to results. Determinism is the product: a test that behaves differently
each time can't gate CI or support a sign-off. Enforced by an import/dependency test and a
lint rule.

## D4. YAML for Roles, Days and Scripts

Spec files are YAML validated by Zod schemas (with exported JSON Schema). YAML is readable by
non-engineers who review Days and diffs cleanly in pull requests.

## D5. Provider-agnostic model layer, Anthropic adapter first

All AI calls go through one `models` interface with bring-your-own-key, prompt versioning, a
response cache and a ledger of every call. The first adapter targets Anthropic; others can
be added without touching callers.

## D6. One monorepo; the GitHub Action in its own repo later

Core packages change together, so they live in one pnpm + Turborepo monorepo. The GitHub
Action will get its own repository when it ships, because the Marketplace requires one
action per repository with `action.yml` at the root.

## D7. The name: Shakedown, under `shakedown-dev`

A shakedown is a trial run before going live, which is exactly what the tool does. Other
names we considered are already used by active projects in the same space. The GitHub org
and npm scope are `shakedown-dev`, always lowercase.

## D8. Broad positioning

The project is pitched as "a realistic day of real users on any web app", not only as a
UAT tool for business software. Any team shipping an app with more than one kind of user can
use it; acceptance-testing workflows build on the same core.

## D9. Plain vocabulary

Role, Day, Script, Shift, Run, Finding. Plain words anyone can follow, and deliberately
different from the vocabulary other tools use.

## D10. Product Map, test links and a human review gate

Before planning, Discovery writes a Product Map from the code, routes, permissions, data
model and existing tests. Every step carries links to the tests that already cover it, so
gaps are visible. A human approves every Day before anything runs. This grounds scenarios in
the real code and keeps people in control.

## D11. Read-only live view; screenshot policy

The live view subscribes to Runner events and can't affect timing or results. Screenshots
follow `all | issues | none` (default `issues`); sign-off mode forces `all` and full
evidence. Watching must never change results, and evidence cost is the user's choice except
where a sign-off needs everything.

## D12. Node 24 recommended, Node 22.13+ supported (2026-12-11)

`.nvmrc` pins 24 (LTS); `engines` is `>=22.13`, the first 22.x where `node:sqlite` is
unflagged. CI tests 22, 24 and 26. Node 22 reaches end of life in April 2027, so supporting
only 22 would have been short-lived.

## D13. TypeScript 7 compiler, no bundler (2026-12-11)

Packages build with `tsc` straight to ESM `dist/`. No bundler means fewer moving parts and
source maps that match the code. If the native compiler causes tooling trouble we can drop
to TypeScript 6 without other changes.

## D14. Target check decides on the literal host (2026-12-11)

Loopback, private-network IP literals, `.local`/`.internal` and `targets.allowedHosts` pass
without verification. A public hostname that *resolves* to a private address still needs
verification. Deciding by DNS answers would open DNS-rebinding and SSRF-style holes.

## D15. DNS verification walks up to two labels (2026-12-11)

The `shakedown-verification=<token>` TXT record is accepted on the host or any parent with at
least two labels (`a.b.example.com` → `b.example.com` → `example.com`), never on a bare TLD.
This avoids shipping a Public Suffix List. Registry-level suffixes like `co.uk` can't be
written to by users anyway.

## D16. Rate limit default: 10 requests/second per host, burst 20 (2026-12-11)

A token bucket per host, shared by every Shift in a Run and applied to all browser requests
including localhost. A page load can be dozens of requests, so the burst keeps normal pages
fast while the steady rate stays polite. Rate limiting only changes timing, never results.

## D17. Test links live on Day steps; Script steps inherit (2026-12-11)

Day steps carry `testLinks`; each Script step names its `dayStep` and inherits those links.
Script steps may carry their own links only when there is no Day. One source of truth
avoids duplicated links drifting apart.

## D18. Script steps are a closed set of typed actions (2026-12-11)

`goto`, `click`, `fill`, `select`, `waitFor`, `expect` (exactly one of `visible`, `text`,
`value`, `count`, `url`). Targets are `{ testid }` or `{ role, name }`, never text-only.
Values can use `${data.*}` from the Project and Script data. There is no custom-code escape
hatch: it would hurt reviewability by non-engineers and make determinism harder to guarantee.

## D19. Evidence layout (2026-12-11)

Each Run writes `.shakedown/runs/<run-id>/` containing `run.json` (manifest and results),
`junit.xml`, one Playwright trace per Shift, and per-step folders
`shifts/<shift>/steps/<nn>-<step-id>/` with `screenshot.png`, `dom.html`, `console.jsonl` and
`network.jsonl`, written according to the screenshot and evidence policies. Easy to browse by
hand and to link from reports. A content-addressed store can be added later for sign-off
packs.

## D20. What `--verify` compares (2026-12-11)

`--verify N` runs N times, resetting state before each Run, and compares the tuple
(shift, step id, status, failed check) for every step. Timestamps, durations and run ids are
excluded. Run ids are `<UTC timestamp>-<short hash of the Scripts and seeds>`.

## D21. Phase 1 Runs are sequential, with a state reset before every Shift (2026-12-11)

Until multi-role Runs with sync points exist (Phase 2), Shifts in a Run execute one after
another, and the Project's reset hook runs before each one. Single-role Scripts are written
against the seeded state, so sharing state between unrelated Shifts would make results
depend on Script order. Phase 2 introduces shared state with one reset per Run.

## D22. Secrets are scrubbed inside the trace, not just around it (2026-12-11)

Playwright traces record form POST bodies and input values in DOM snapshots, so pausing
tracing during a password fill is not enough. After each Shift the runner rewrites the trace
zip (with `node:zlib`, no extra dependency) and replaces every secret, in raw, URL-encoded,
form-encoded and JSON-escaped forms. Anything typed into a `type=password` field counts as a
secret. A trace that can't be scrubbed is deleted rather than kept.

## D23. Navigation guard applies to the main frame only (2026-12-11)

During a Shift, main-frame navigations must stay on hosts that passed the target check.
Embedded third-party frames and subresources (CDNs, fonts, payment widgets) are not targets.
They are rate-limited and carry the Shakedown user-agent, but are not blocked.

## D24. Clock freezing deferred (2026-12-11)

The runner fixes locale, timezone, viewport and color scheme, but does not yet freeze the
browser clock. The demo apps don't need it. A per-Project opt-in will be added when a Script
needs time-dependent behaviour, because freezing timers can break some apps.

## D25. State resets once per Run; a Run is one shared world (2026-12-12)

Clarifies D21. The rule is: **state resets once per Run, and a Run is one shared world.**

- A single-role Run is one Script, so it gets its own reset. `shakedown run a b` with two
  single-role Scripts is two single-role Runs, each starting from a fresh reset (the Phase 1
  behaviour, unchanged).
- A multi-user Run (Phase 4) shares one state across all its Shifts, with one reset at the
  start. That shared state is the point: collisions only happen in one world.
- An exported Playwright spec behaves like a single-role Run: its fixture resets once before
  the test.

Considered: a reset before every Shift even in multi-user Runs (makes collisions impossible)
and no reset at all (results depend on Script order and on leftovers from earlier Runs).

## D26. Sync points: the Day's timeline is the source of truth; Scripts carry signal/waitFor (2026-12-12)

- A **Day** holds a `timeline:` block: the ordered list of who does what relative to whom.
  The Planner writes it and humans review it, because it shows the whole collision in one
  place.
- The **Compiler** turns the timeline into `signal` and `waitFor` steps inside each Script,
  so every Script is self-contained and readable on its own.
- When a Script runs alone, or is exported to Playwright, a `waitFor` whose partner Script
  isn't in the Run is skipped and the skip is noted in the output. A Script therefore always
  works as a single-role Run.
- Sync points are owned by the Runner's shift clock, not by drivers. A driver only executes
  typed actions; the clock decides when each Shift may continue. So one Run can mix a phone,
  a browser and a desktop app (Phase 9) without any driver knowing about the others.

Considered: timeline only (Scripts not self-contained, export can't see their order) and
signal/waitFor only (no single place to review a collision).

## D27. Invariant probes: HTTP and custom functions in core; SQL as optional add-ons later (2026-12-12)

- Core supports **HTTP** probes and **custom function** probes. A custom function is a
  TypeScript file in the user's repo that receives a context object (base URL, Run and
  checkpoint info, a rate-limited fetch) and may use the app's own code, ORM and
  credentials to read state.
- Shakedown core adds no database drivers and never handles database credentials.
- Native SQL probes come later as separate optional packages (for example
  `@shakedown-dev/invariants-postgres`) that read their connection string from an
  environment variable only, never from spec files. The core schema's `sql` probe type moves
  out with them.
- The demo apps keep their HTTP endpoints for invariants.

Why: the user's own code already knows how to reach its data safely; bundling DB drivers
would grow the install and put credentials in Shakedown's hands.

## D28. Frozen browser clock is built in Phase 2 (2026-12-12)

Supersedes D24. Compiled Scripts on real apps will meet time-dependent UI (greetings,
"today" filters, expiry dates), so the clock can be frozen per Project as an opt-in, through
the driver interface alongside the other typed capabilities. It stays opt-in because freezing
timers can break some apps. Drivers that can't freeze a clock report that as a capability,
and a Script that needs it fails setup with a clear message instead of running unfrozen.

## D29. Node 24 for local development (2026-12-12)

Local development uses Node 24, the recommended LTS from D12, so local runs match CI.
`.nvmrc` says 24, and a check warns when running on an odd-numbered (non-LTS) Node version.
Supported range is unchanged (`>=22.13`).

## Strategy decisions

These shape the product rather than the code. They are numbered separately (S1, S2, ...).

### S1. Three tracks on one engine, developers first

Shakedown is built in three tracks on the same deterministic engine, in this order:

1. **Developer track (launch 1):** zero config, agent-friendly, Playwright export, PR
   comments with bug videos.
2. **Devices track (launch 2):** the same engine on Android emulators, iOS simulators and
   native Windows and macOS apps, so one Run can mix devices.
3. **Enterprise track:** review workflows, sign-off packs, recorded shifts and hosted runs.

Developers drive adoption; teams rolling out business software drive revenue. Nothing planned
for the enterprise side was dropped; it comes later.

### S2. The pitch: "Your coding agent ships the feature. Shakedown proves it works for real users, before you merge."

AI coding agents now write features in minutes, and checking them has become the slow part.
Shakedown is the check: realistic users, on your app, the same way every time.

### S3. Run modes: draft, ci and signoff

The human review gate applies where it matters. `draft` (the local default, and the default
for agents) runs freshly written Days and Scripts straight away and labels every result
"draft". `ci` (the default when `CI=true`) runs only approved Days and Scripts unless
`--allow-unapproved` is passed, which is printed in the output. `signoff` never runs
anything unapproved and forces full screenshots. This removes friction from a first run and
from the agent loop without weakening CI or sign-off.

### S4. Export plain Playwright specs

Compiled single-role Scripts can be exported as ordinary `.spec.ts` files that run with
`npx playwright test` and no Shakedown runtime. No lock-in, works in any CI, and positions
Shakedown on top of Playwright rather than against it.

### S5. PR comments with bug videos, free for public repositories

The GitHub Action comments on each pull request with what ran, what broke and a short video
of the failing step. Free for open-source repositories, where every comment is also seen by
other developers.

### S6. Launch with responsibly disclosed real bugs

Before launch, Shakedown is run on self-hosted copies of well-known open-source apps. Every
bug is reported privately to the maintainers first, and published only after a fix or with
their go-ahead. Real bugs in real apps are better evidence than demos.

### S7. Devices as a second launch, on the same engine

Android emulators, iOS simulators and native Windows and macOS desktop apps come after the
web launch, through one driver interface the Runner talks to. One Run can then mix a customer
on a phone, a cashier in a browser and a manager on a desktop app. Cross-device multi-user
Runs are unique, and keeping them for a second launch protects the first.

### S8. Token efficiency is measured per verified change, over a project's life

Shakedown's token claim is about the whole lifecycle, not one page: AI is paid once at
compile time, runs are free, only affected Days run after a change, and when AI does look at
a screen it uses the cheapest view that answers the question. Every AI call is recorded with
real token counts, and an open benchmark in `bench/` compares tools on the same model and
tasks, publishing losses as well as wins.

### S9. Domain-neutral; ERP is where it started, not what it is

Shakedown fits any app with more than one kind of user: shops and marketplaces, social and
community apps, CRMs and SaaS, booking and delivery, fintech, learning, internal tools and
ERPs. Nothing in the core assumes a domain. Role packs (data files per app type) give the
Planner a head start, and the demos span e-commerce, social and ERP.

## D30. How run modes are chosen and labelled (2026-12-12)

Implements S3.

- The mode comes from `--mode`, else `ci` when the `CI` environment variable is set (and not
  `0`/`false`), else `draft`. It is deliberately **not** a `shakedown.yaml` setting: a
  committed config must not be able to turn CI into draft mode. The old `run.signoff`
  setting is replaced by `--mode signoff`.
- `draft` runs draft Days and Scripts without a flag, but never anything a reviewer marked
  `rejected`: a rejection is a human decision, and draft mode only skips the wait for one.
- `ci` keeps the Phase 1 gate, including `--allow-unapproved` (recorded in the output).
  `signoff` refuses unapproved files and refuses `--allow-unapproved` itself.
- Labels: `run.json` records `options.mode` and the unapproved Scripts; JUnit adds a `mode`
  property and prefixes suite names with `DRAFT` / `[draft]`; the console prints a draft
  banner and "(draft)" on the verdict. Reports and Studio show the same label.

## D31. The driver interface (2026-12-12)

The Runner no longer calls Playwright. It talks to `@shakedown-dev/drivers`:

- A `Driver` opens one fresh, isolated `DriverSession` per Shift and has a `resetApp()` hook
  for surface-level state (Android app data, a simulator, a desktop app's data folder). The
  Project's HTTP reset hook stays in the Runner.
- Sessions take **typed, resolved actions** (`open`, `click`, `fill`, `select`, `waitFor`) and
  answer **reads** (`visible`, `text`, `value`, `count`, `location`). `expect` logic, polling,
  interpolation, evidence policy, Findings and sync points stay in the Runner, so every driver
  gets them for free and they behave identically across surfaces.
- Targets stay `{ testid }` or `{ role, name }`; the interface documents how each platform maps
  them (data-testid, resource-id, accessibilityIdentifier, AutomationId, AXIdentifier).
- Also on the interface: screenshot, markup snapshot (named per surface), a neutral structured
  tree (`UiNode`) for AI packages, log events, recordings that the driver scrubs of secrets
  before keeping, a network policy the Runner hands in (target check + rate limit), and a
  capability list (`fixedClock`, `recording`, `logs`, `networkPolicy`).
- No browser-only words in the interface: "location" and "markup" instead of URL and HTML.
- Scripts name their driver (`driver: web` by default). A Script naming a driver this version
  can't run is refused before anything starts.
- The fixed clock (D28) is `run.clock.fixedTime` in `shakedown.yaml`. The web adapter uses
  Playwright's fixed time: `Date` returns the fixed time while timers keep running, which is
  less likely to break apps than pausing timers.
- `drivers` and `export` join the deterministic packages in the boundary test and lint rule.
  `perception` is importable only by `discovery`, `compiler`, `healer` and `recorder`.

Considered: putting `expect` polling in each driver (duplicated, and could drift between
surfaces) and exposing Playwright's `Page` through the interface (would make every other
driver a Playwright imitation).

## D32. Playwright export layout (2026-12-12)

Implements S4. `shakedown export --playwright [dir] [scripts...] [--out e2e/shakedown]` writes:

- one `<script>.spec.ts` per Script (one Role each), one `test.step` per Script step, with the
  Script's `${data.*}` values kept as readable references into a `data` object;
- `shakedown.fixture.ts`: the same pinned browser settings as a Run, the Shakedown
  user-agent, a state reset once before each spec (a spec is a single-role Run, D25), the
  fixed clock when configured, and the action/expect timeout;
- `playwright.config.ts` with one worker, because every spec shares the app and resets it.

Run with `npx playwright test -c e2e/shakedown`. The base URL can be overridden with
`SHAKEDOWN_BASE_URL`. Sync points become annotations (skipped waits are noted, D26). Rejected
Scripts and Scripts for non-web drivers are skipped with a reason. Exported files don't carry
the target check or rate limit; they only target the Project's own base URL.

### S10. Agent-first AI: your coding agent does the reasoning

Every AI step (Discovery, planning, compiling, later healing and triage) is split into
deterministic **tools** (scan the repo, start the app, read the screen compactly, try actions,
validate output against the schemas, save files) and a **task brief** (instructions plus the
expected output schema).

- **Agent-hosted (default, free):** the developer's own coding agent (Claude Code,
  Antigravity, Cursor, Codex and others) reads the brief, calls the tools through MCP, reasons
  with its own model and login, and submits the result, which Shakedown validates and saves.
  In this mode Shakedown makes no model calls and never touches credentials.
- **Built-in (optional, bring your own API key):** the same briefs and tools, run by
  Shakedown's own loop with an API key, for headless use such as CI, schedules and the PR bot.
  Subscription or OAuth tokens are never supported.
- **Runs never need AI:** compiled Scripts run with zero tokens everywhere.

Why: a free path for every developer who already pays for a coding agent, no routing through
anyone's subscription credentials, and zero model cost for Shakedown itself. Token efficiency
now protects the user's own quota, so Shakedown measures the size of everything it returns
to the agent.

## D33. Agent-hosted mode: briefs, tools and the MCP server (2026-12-12)

Implements S10 for Discovery first; planning and compiling follow the same shape.

- **Where things live:** each AI step's brief and its domain tools live in that step's package
  (`discovery` now; `planner` and `compiler` next). Shared tools (setup, app, screens,
  validation, run, report, export) live in `mcp`, which exports a transport-agnostic
  `allTools()` registry; the future built-in loop calls the same list. The tool contract
  (`ToolDefinition`, `ToolContext`) is in `core`, the brief format in `spec`.
- **Guided job:** `next_task` derives the next step from the project files alone (no project
  file, no Product Map, no Days, no Scripts, else run) and returns its brief. Flat tools stay
  available. Being stateless, it repeats exactly and survives restarts.
- **Submissions are additions:** the agent submits only what static analysis can't know; the
  static scan is merged in by Shakedown and stays `static`, everything submitted is `ai`.
  Fewer tokens, and a guess can never be relabelled as a fact.
- **Generated files** go straight into `shakedown/` (Product Map, and later Days and Scripts
  as `status: draft`), reviewed through git diff. Run state, scans and ledgers go to
  `.shakedown/`. Agents can never approve anything.
- **Safety:** `init_project` accepts only local or private base URLs and only a start command
  Shakedown detected itself; `read_file` refuses secrets files and paths outside the repo;
  every result is redacted (known secrets plus secret-looking values); screens follow the
  same target check, user-agent and rate limit as Runs.
- **Measured:** every result ends with its size and is appended to
  `.shakedown/agent-ledger.jsonl` with the task it served. Text tokens are estimated as
  characters / 4, images as width × height / 750. Real token counts from a model API are only
  available in built-in mode and go to the `models` ledger there.
- **MCP SDK:** the official `@modelcontextprotocol/sdk`, stdio transport, started with
  `shakedown mcp`. Setup lines per agent are in `docs/agents.md`.

Considered: one `tasks` package for every brief (one registry, but thin domain packages),
and flat tools without a guided job (more agent mistakes, harder to measure per task).

## D34. Planning and compiling, agent-hosted (2026-12-12)

- **Role packs are data** (`packages/rolepacks/packs/*.yaml`), validated by a schema, with a
  contributing guide. Discovery ranks them deterministically from the words in routes,
  entities and role ids; the agent confirms them in the Product Map.
- **Test links are honest by construction.** Shakedown computes static candidates per route
  (integration/e2e tests whose own body mentions the path; unit tests whose file imports a
  module the handler reaches within two hops). The agent picks the candidates that exercise
  the same behaviour; those stay `static`. Anything else it links is stored as `ai`
  (unconfirmed), and a link to a test that doesn't exist is refused. Day steps record the
  routes they use, for linking now and change-aware selection later.
- **Days are single-role for now**, one normal and one busy per Role that appears in a
  feature; `next_task` asks for whatever is missing. Role files are written from the Product
  Map when a Day first needs them.
- **Compiling runs in draft mode** on draft Days (the old stub refused drafts; draft mode makes
  that unnecessary, and nothing gates CI until a human approves). `submit_script` forces
  `status: draft`, checks Day steps, `dayStep` on every step and `${data.*}` references, shows
  the diff, then replays the Script 3 times. A check that fails while following the Day is
  reported as a likely Finding, not as an error. Seeded test accounts go to
  `shakedown.yaml` under `data.users.<role>` via `set_test_account`; `app_reset` gives the
  agent a clean world before each walk.
- **The eval** replays a recorded agent session per demo app (written by answering the exact
  briefs) over MCP on a fresh copy with no Shakedown files, then grades role pack, test
  inventory, links and gaps, the planted bug, repeatability and the size of all tool output
  against `examples/<app>/eval/answer-key.yaml`. It runs in CI with no model and no key.

## D35. Built-in mode: models, cache, ledger and loop (2026-12-12)

- `models` has provider-neutral types. Provider-specific content (for example thinking blocks)
  travels as opaque blocks passed back unchanged, so a third provider (the user's agent
  supplying completions through MCP, Phase 3) fits without changing callers.
- The Anthropic adapter reads the key from `ANTHROPIC_API_KEY` and passes it to the SDK
  explicitly, which stops the SDK from using an auth token, a saved login profile or any other
  OAuth credential. **API keys only; subscription or OAuth tokens are never supported.**
- Default model `claude-opus-5-5`, with prompt caching across the loop's turns and the API's
  server-side refusal fallback (`fallbacks: "default"`), so a safety decline is retried on a
  suitable model within the same call.
- Every call goes through a response cache keyed by model + prompt version + prompt hash +
  input hash, and is appended to `.shakedown/model-ledger.jsonl` with real token counts from the
  API and an estimated cost; cache hits are recorded with zero tokens.
- `runBuiltIn` (in `mcp`, next to the registry) runs the same briefs and tools as agent-hosted
  mode, through the same redaction and size ledger. Tests replay recorded sessions through a
  fake provider; one live test runs only with `SHAKEDOWN_LIVE_TEST=1` and a key.

## D36. The terminal entry point (2026-12-12)

`shakedown` with no command, in a repo: if Scripts exist, it runs them all with no AI. If the
app doesn't answer, it starts it with `app.start`, or with the one clearly best detected
command, or asks once (only in a terminal) when several fit, and saves the answer in
`shakedown.yaml`; it stops the app afterwards. If Days or Scripts are missing, it explains the
two ways to create them (your coding agent over MCP, with the setup line for the agent it
detects; or `shakedown build` with an API key) and creates nothing itself: spending tokens is
always an explicit choice.

## D37. Studio v1: server-rendered HTML, plain JavaScript, SSE (2026-12-12)

No framework: `node:http`, HTML rendered on the server (everything escaped), one small inline
script for the live view, and server-sent events for Runner events. It loads instantly, adds no
dependencies and has no build step. It binds to 127.0.0.1 only, starts Runs only from its own
origin, and serves evidence inertly (captured DOM as text, strict content security policy). The
live view subscribes to the Runner's read-only event source, so watching never changes a Run.
Considered: Preact with Vite (nicer as Studio grows into review and approval in Phase 10, at the
cost of dependencies and a build step).

## D38. One source of product names, and a rename script (2026-12-12)

"Shakedown" is a working name (the npm scope and the name are used by others). Until the final
name is picked, nothing is published, and renaming must be one command.

- **One place:** `packages/spec/src/product.ts` holds four literals (display name, slug, npm
  scope, GitHub org). Everything a user sees or types is derived from them in `PRODUCT`: CLI
  binary, CLI package, config file (`<slug>.yaml`), spec folder (`<slug>/`), state folder
  (`.<slug>/`), env prefix (`<SLUG>_`), MCP server name, Studio title, project URL, user-agent,
  `/.well-known/<slug>.txt`, DNS TXT prefix and export folder. `spec` is the lowest package, so
  every other package (and `core`, which re-exports it) can read it.
- **Code never hard-codes a name.** Identifiers were made neutral (`CORE_VERSION`,
  `createMcpServer`, the run.json field `toolVersion`, the exported fixture `appReset`).
  `scripts/product-names.mjs` strips comments and reports any name left in code outside
  `product.ts` and `@scope/package` specifiers; it runs in `pnpm lint` and in
  `packages/core/test/product-names.test.ts`. Prose (comments, Markdown, YAML/JSON fixtures)
  may say the name: the rename script rewrites it.
- **Rename:** `pnpm rename-product --name "New Name" --slug newname --scope @newscope [--org x]`
  rewrites scope, org, env prefix, name and slug (in that order) in every text file except
  this log, renames paths containing the slug, then checks for leftovers.
  `node scripts/prove-rename.mjs` copies the repo to a temp folder, renames it to a dummy name,
  and runs install, lint, build and test there.
- MCP tool names (`next_task`, `run_scripts`, ...) carry no product name, so agents' habits
  survive a rename.

Considered: keeping identifiers like `createShakedownServer` and letting the script rewrite
them (breaks with names that contain spaces, and hides real hard-coded strings among
thousands of harmless ones).

## D39. Approval stays human, and is bound to content (2026-12-12)

Supersedes the manual "set status: approved, approvedBy, approvedAt" from D30.

- **Who:** `<bin> approve <ids...>` and `<bin> reject <ids...> [--reason]` in the terminal, and
  Approve/Reject buttons on Studio's report page. Both record the repo's git user
  (`user.name <user.email>`); with no git user they refuse. Studio's buttons are forms that
  only work from Studio itself (same origin plus a per-Studio token).
- **What:** an approval writes `status`, `approvedBy`, `approvedAt` and `approvedHash`, the
  `reviewHash` of the file's YAML data without review fields and expectation confirmations
  (keys sorted; comments and layout don't count). `approvedHash` is now required when
  `status: approved`.
- **Edits undo approval:** when a file's hash no longer matches, the project loader treats it as
  a draft and lists it in `staleApprovals`. `ci` and `signoff` refuse it ("changed since X
  approved it"), `validate` and Studio say so, and draft mode still runs it.
- **Agents only ask:** the MCP tool `request_approval` appends to
  `.<slug>/approval-requests.jsonl` and returns the Studio link and the terminal command;
  Studio shows open requests at the top. Submission tools strip every review field and
  confirmation (`stripReview`) and save drafts. A test checks that no MCP tool besides
  `request_approval` is review-like, that no AI-side package imports the review functions or
  names a review field, and that a submitted "approved" Script is saved as a draft.
- **Limit, stated plainly:** an agent with its own shell or file access can still run the CLI
  or edit YAML. The content hash makes such an edit visible (the file turns draft and the diff
  shows the review lines) and pull-request review catches it; Shakedown's own tools never
  widen what an agent can do. A CI check that review lines were changed by a human commit is a
  Phase 5 candidate.

Considered: approvals in a separate signed file (more moving parts, same local limit) and no
content binding (an approved Day could be changed silently).

## D40. Cited expectations, and "Needs a look" (2026-12-12)

A model that writes a Day can be wrong about what the app should do. Checks built on a guess
must not become Findings that send a coding agent to "fix" correct code.

- **Expectations live on Day steps:** `expectations: [{ id, says, value?, source? }]`. A
  `source` is `{ kind: code | test | docs | rolepack, ref }` with refs `path:line[-line]`,
  `path#test name`, `path:line` or `path#heading`, and `pack-id/rule-id`. The schema checks the
  shape; `checkDayCitations` (core) checks that the file is inside the repo and not a secret,
  the line exists, the test name appears in the test file, the heading exists, the rule exists.
  `submit_day` refuses invented sources, and `validate` reports broken ones (citations are
  relative to the folder that holds the spec folder).
- **States:** `cited` (has a source), `confirmed` (a human ran `confirm` or pressed Confirm in
  Studio; writes `confirmedBy`/`confirmedAt`), else `unconfirmed`. Confirmations don't change a
  Day's approval hash (D39), so confirming doesn't undo an approval.
- **Scripts link checks to expectations:** an `expect` step names `expectation: <id>` of its
  Day step. For Scripts with a Day, every text/value/count/url check must name one and use its
  value; `visible` checks are structural and need none (the healer's territory).
- **Runner:** a failed value check against an unconfirmed expectation, where a value *was* read,
  gets step status `needs-look` and a `needsLook` entry in run.json; it is not a Finding, never
  fails the Run, and the Shift continues. A missing element is never "Needs a look". Once
  confirmed, the same failure is a Finding.
- **Every output** shows the category: terminal (`? Needs a look`, with the confirm command),
  run.json, JUnit (`skipped` with the reason, plus a `needsLook` count property), Studio (its
  own section with Confirm buttons, expectation chips on each step), MCP (`run_scripts`,
  `report`).
- Briefs (plan 1.1.0, compile 1.1.0) ask for expectations with sources, read from the code, and
  say to leave a source out rather than invent one.

Considered: treating every model-written value as unconfirmed until a human confirms it (safe,
but most real checks would then never become Findings without manual work) and letting cited
values skip validation (a model could cite a line that does not exist).

## D41. Change-aware selection: `select`, `run --affected`, MCP `run_affected` (2026-12-12)

- **Input:** `git diff --unified=0 <base>` against the working tree (default base `HEAD`), plus
  untracked files. Paths are relative to the app's repo root, which is the folder that holds the
  spec folder.
- **Mapping, deterministic and explainable:** spec files select themselves; dependency and build
  files select everything; tests never select (they don't change the app); docs only through
  citations; code is followed from changed lines to route handler blocks, through enclosing
  functions and their uses (whole-word search, comments and imports skipped, six hops, a name
  used more than 40 times counts as unknown), and test ids in changed lines select the Scripts
  that target them. Day expectations citing the changed lines select their Day.
- **Unsure means include:** top-level changes fall back to the routes whose handler files import
  the file; untraceable code, markup, styles and unknown files select everything, with the
  reason listed.
- `select` is a deterministic package (boundary test and lint rule) with no parser dependency.
  The marketplace demo now carries the spec files its recorded session produces
  (`packages/mcp/scripts/replay-session.mjs`); the eval still starts from zero files because it
  copies the app without the spec folder.
- Samples and expected picks: `docs/select.md`, tested on real git diffs.

Considered: a TypeScript-compiler call graph (precise for TS only, heavy, and the CLI must work
on any stack) and file-level import reachability alone (on small apps every route lives in one
file, so it would select everything).

## D42. Agent-readable results (2026-12-12)

`report` turns a Run into one compact record per Finding and per "Needs a look" item: what
happened, expected vs actual with the expectation and its source, the step and the action just
before it, where to look (Day step routes with their handler locations, the cited rule), a repro
command and the evidence folder. MCP `run_scripts`, `run_affected` and `report` return this by
default (`format: human` gives the terminal summary). Measured on the pharmacy bulk-sale Finding:
856 characters (≈ 214 tokens) for the whole result, against ≈ 1,268 tokens for run.json. The
text tells the agent what to do: fix the app for a Finding, never edit the expected value; leave
"Needs a look" to a human; heal a Script when the UI changed.

## D43. Healing in the loop (2026-12-12)

- **Runner:** when a step with a target fails and the target matches nothing on the screen
  (`count == 0`), the step is marked `drift` and its Finding has kind `drift`; the screen's
  structured tree is kept as `ui-tree.json`. A failed value check is never drift. The Runner
  only stores the driver's neutral tree; it never uses perception.
- **Baselines:** Runs started by the CLI, Studio and MCP save, for Scripts that have none yet,
  the tree before each targeted step of a passing Shift (`.<slug>/baselines/<script>/`). Compile
  and healing replays rewrite them.
- **Brief:** `heal_script` (healer, AI side) returns the broken step, the Script around it, the
  perception diff between the baseline and the current screen, and elements named like the old
  one. Measured on the marketplace rename: well under 800 tokens.
- **Patch:** `submit_script_patch` accepts the whole Script with only `target`s changed (and
  `waitFor` steps added); values, checks, expectations, order and steps can't change. It shows
  the diff, saves the Script as a **draft** with `healed: { at, steps, previousStatus }` (option
  4a: draft runs use it, ci and signoff refuse it until a human approves), replays it and
  rewrites its baselines.

Considered: keeping the patch in a side file until approved (the loop would stay red) and
healing on any failure (it would hide real bugs behind changed selectors).

## D44. Integrations: a Claude Code plugin and rules snippets (2026-12-12)

`integrations/claude-code/` is a plugin (MCP server plus a `shakedown-agent-loop` skill) with a
local marketplace manifest in `integrations/.claude-plugin/`. Its MCP command is a small launcher
that uses the repo's build when the plugin sits in a checkout and `npx` otherwise, so the same
plugin works before and after publishing. `integrations/snippets/` holds the same loop as
`CLAUDE.md`, `AGENTS.md` (Codex and others), Cursor (`.mdc`, always applied) and Antigravity
(`.agent/rules`, always on) rules. The rules say what to do with each result kind, including the
one judgement call: a Finding that is exactly the change the user asked for means the Day is out
of date, so the agent updates it as a draft and requests approval instead of silently editing
checks. Verified with Claude Code 2.1.346 (validate, local install, skill and server inventory,
MCP handshake, `claude mcp add` connected); Codex, Cursor and Antigravity have written steps in
`integrations/README.md`.

## D45. Speed and the publish-time CLI bundle (2026-12-12)

- **Speed budget met** without parallel Shifts (option 3a): `run --affected` after a one-line
  change takes 8.6 s on demo-marketplace (2 Scripts) and 8.4 s on demo-pharmacy (3 Scripts),
  end to end from a cold CLI. Change-aware selection is the main saving; "skip unchanged Shifts"
  is the same thing.
- **Warm browser:** a Runner option `driver` reuses a running browser; `verifyRuns` launches one
  for all N runs, and the MCP server keeps one per agent session (`warmDriver`) for
  `run_scripts`, `run_affected`, `submit_script` and `submit_script_patch`. Every Shift still
  gets a fresh, isolated context. Repeated `run_affected` calls drop from 8.8 s to 6.2 s on the
  marketplace.
- **Bundle (exception to D13, publish time only):** `pnpm bundle-cli` builds
  `packaging/cli-bundle/out` with esbuild 0.28.2 (already in the lockfile through Vite; now a
  root dev dependency): one ESM file for the CLI and every workspace package (798 modules,
  1.6 MB, 421 KiB packed), role packs as data next to it, Playwright as the only dependency
  (it ships browsers). The generated package stays `private: true` so it can't be published by
  accident. The workspace packages stay unbundled for people building on top.
- **Measured** (`pnpm measure-cli`, empty npm cache, both download Playwright): `npx` from the
  local tarball to first output 7.3 s for the bundle against 19.5 s for the 22 separate packages;
  a second `npx` 1.1 s against 2.4 s; node_modules 20 MB / 204 files against 58.8 MB / 9,741.

Considered: Rolldown through Vite 8 (no new direct dependency, less proven for Node CLIs) and
parallel single-role Shifts (needs an isolated reset per worker; not needed for the budget).

## D46. Benchmark harness v1 (2026-12-12)

`bench/` runs fixed tasks on the demo apps against a pluggable list of tools (Shakedown, Playwright
MCP, agent-browser to start). Real runs drive the user's own `claude -p` with one fixed model and
record what Claude Code reports: tokens (input, output, cache), cost, turns, time, and success
against per-task rules on the final answer. Each run gets a fresh git copy of the app and a fresh
server; tasks with a patch run the patched app from source. Shakedown's side also runs without a
model from recorded sessions (`--replay`), reporting its tool output size and time, so CI can
watch for regressions. The harness never handles credentials: real runs use whatever the user's
CLI is logged in with, on their machine.

### S11. The Recorder joins the developer track (Phase 4)

A developer can record one Role's real use of the app and use it three ways: replay it as a
Script, teach the agent with it (briefs take recording ids as worked examples), or extend it
into a normal day, a busy day, edge cases and collisions. Values the developer marks while
recording are confirmed checks; everything else on screen is stored as "observed" only,
because the app may already be wrong. People who know their product seed the agent's first run
with real flows: better accuracy, fewer tokens, and a strong demo. The enterprise Recorder (a
browser extension for non-technical staff) stays in Phase 10.

## D47. Approvals are guarded by pull-request review, made impossible to miss (2026-12-12)

Answers the Phase 3 question on trusting approvals in CI. Agents commit under the user's
identity and can use their signing key, so neither commit authors nor signatures can tell a
human approval from an agent's. Shakedown does not pretend to; it makes approval changes
visible to the human who reviews the PR.

- **CI section:** in `ci` and `signoff` modes, `run` compares the spec folder with a base ref
  (`--base`, else `origin/$GITHUB_BASE_REF`, else `origin/main`, `main`, `origin/master`) and
  prints "Approval changes since <base>" with one line per change kind and name ("Approved in
  this PR: 2 Days, 1 Script, by Ada <ada@x>") and every file. Changes are: approved (including
  re-approval of changed content), rejected, back to draft, and confirmed expected values.
  `run.json` carries the same list as `approvalChanges`, for the Phase 5 PR comment. No base
  ref means a one-line note, never a failed Run. The logic is `select`'s `approvalChanges`.
- **Code owners:** `init` prints a `CODEOWNERS` line for the spec folder and writes it with
  `--codeowners <owners>`; the docs recommend "Require review from Code Owners".
- **Agent rules:** the Claude Code skill and every rules snippet say never to run `approve`,
  `reject` or `confirm`; `docs/agents.md` shows deny rules for Claude Code project settings and
  the equivalents for Codex, Cursor and Antigravity, and says plainly that text-matching deny
  rules can be worked around.
- **Not done:** no commit-author or signature heuristics (they would give false comfort).

Considered: flagging approvals in commits whose author email matches a bot (agents use the
human's identity, so it catches nothing that matters) and requiring signed approval commits
(the agent can sign too).

## D48. Healing baselines in CI come from the base branch (2026-12-12)

Answers the Phase 3 question on healing baselines.

- **Locally** baselines stay in `.<slug>/baselines/`, written by passing Shifts (D43).
- **In CI** they are rebuilt from the base branch's last green run and cached as a CI artifact;
  the Phase 5 Action does the caching. The logic is `rebuildBaselines` in `runner`, and
  `<bin> baselines rebuild --from <ref> [--prepare "npm ci"]` runs it by hand: it checks out the
  ref in a temporary git worktree, runs the optional prepare command (given by the person
  running it, never read from a spec file), starts that commit's app with `app.start`, runs
  every Script that isn't rejected in draft mode with no AI, keeps the trees of the Shifts that
  passed, replaces the baselines folder as a whole and writes `manifest.json` (commit, ref,
  time, which Scripts have a baseline). It refuses to start when something already answers at
  the base URL, because the trees would come from the wrong app.
- **No baseline:** when a step's element is missing and there is no baseline tree for that
  step, the step stays a Finding (never drift) and both the step note and the Finding message
  say "no baseline", with the rebuild command.

Considered: committing baselines to the repo (noisy diffs on every UI change, and stale the
moment the base branch moves) and treating every missing element as drift when there is no
baseline (would hide real breakage behind a healing proposal).

## D49. The Recorder, developer version (2026-12-12)

Implements S11.

- **Driver-neutral capture:** drivers gain an optional `captureHuman(options, listener)` and a
  `humanCapture` capability. Events are neutral (`click`, `fill`, `select`, `check`, `open`,
  `stop`) with an `ElementTarget`, the accessibility info around it (role, name, label,
  landmark, heading) and the screen tree right before the event. The web adapter injects a
  capture script and a toolbar (open shadow root, `aria-hidden`, so the structured tree and
  Scripts never see it) into every main-frame document and reports through a page binding.
  Targets follow the Runner's priority: `data-testid`, else a role + accessible name that is
  unique on the page, else none (replay then refuses that step and says to add a test id).
- **Order and attribution without timers:** a text field reports when the next thing happens
  (not on blur), and each event carries the tree taken in the capture phase, before the app
  handles it. Step k's screen diff is the tree before step k+1 minus the tree before step k,
  so attribution is exact however fast the person acts. Focus changes are dropped from diffs.
- **Secrets:** the page never sends a secret field's value (password, one-time code, card
  fields, `data-secret`, names like "password" or "token"); the driver drops one if a page
  script sent it anyway; the Recorder stores a `${data.*}` reference instead and scrubs known
  secrets from every value and diff. A typed value equal to a string in the Project's `data`
  is stored as its reference, so replays use seeded accounts.
- **Format:** `kind: Recording` YAML in `<spec>/recordings/` (reviewable like every spec file):
  `steps` (action, target, value, context, `at`, `screen`), `checks` (marked values) and
  `observed` (values that appeared, context only, at most 8 per step). Citation kind
  `recording` (`<recording id>#<check id>`); `validate` and `submit_day` check it exists.
- **Replay** is deterministic (no AI): one Day step per recorded step, expectations cited to
  the recording, a Script whose `expect` steps name them. Both drafts. `recording replay`
  verifies 10 times. Measured on the pharmacy cashier sale: 10/10 identical in 5.1 s.
- **Teach / extend:** `get_brief` takes `recordings: [ids]` for plan (1.2.0), compile (1.2.0)
  and the new `extend` brief (1.0.0); `plan_context` and `compile_context` list a Role's
  recordings. `get_recording` returns a compact form (pharmacy cashier sale: 2,793 characters,
  ≈ 698 tokens, against 7,070 for the file).
- The committed teaching example `examples/demo-pharmacy/<spec>/recordings/cashier-sale.yaml`
  was produced by the Recorder driven by a scripted session (`apps/cli/test/record.test.ts`,
  `WRITE_RECORDING_FIXTURE=1`), and says so in `recordedBy`.

Considered: recording raw Playwright codegen output (coordinates and text selectors, no
accessibility context, no marked checks) and reading the screen after a fixed settle delay
(fast actions mix effects between steps; it failed in tests).

## D50. Invariant probes, checkpoints and cited invariants (2026-12-12)

Implements D27 and answers the Phase 3 question on multi-user Days.

- **Probes:** `invariants` runs HTTP probes (through the Run's rate limiter and user-agent, on the
  Project's base URL) and custom-function probes (a JS module in the repo, or TS on Node 23.6+,
  resolved against the spec folder and refused outside the repo; it receives base URL, Run id,
  checkpoint and a rate-limited fetch). No SQL in core (D27).
- **When:** after a `signal` step whose name is in the invariant's `checkpoints`, and at the end
  of every world (`end`), always between steps, never while a Shift acts: same state read on
  every run. Single-role worlds check `end` too.
- **Assertion:** `every: { field op value }`, where `value` may now be `{ field }` (compare two
  fields of the same row, e.g. charged = recorded).
- **Cited invariants:** an invariant gets `source` (same citation kinds as expectations) and the
  human-only `confirmedBy`/`confirmedAt`. Cited or confirmed: a failure is a Finding (kind
  `invariant`, severity data-corruption, the probe's answer kept as evidence) and fails the Run.
  Neither (a model-written rule): the failure is **Needs a look**, never a Finding, never fails
  the Run, until a human runs `confirm invariant:<id>`. A probe that can't run is a Finding for a
  cited rule and Needs a look for an unconfirmed one.
- **Outputs:** `run.json` `invariants` (every check, with world and checkpoint), an `invariant`
  event, an "Invariants" section in the terminal, an `invariants` JUnit suite (skipped for Needs
  a look), and agent records that name the broken rule, its source and the Day's routes. The
  `--verify` signature includes every check and the values that broke it.

## D51. Multi-user Runs on the shift clock (2026-12-12)

Implements D25 and D26 for Phase 4 (option B1a, chosen 2026-12-12).

- **Worlds:** the Scripts of a Day with several Roles form one world: one state reset, one
  shared app. Every other Script is a single-role world. `run <day id>` runs all of a Day's
  Scripts; naming Scripts of the same multi-user Day also puts them in one world.
- **Scheduled, never raced:** one step runs at a time across the world. Shifts take turns in the
  Day's role order (then Script id), **one step per turn (round-robin)**. A `waitFor: { signal }`
  holds its Shift until a partner's `signal` step passes; a signal no partner can reach any more
  releases the wait as a stopped step (no extra Finding when the partner already failed; a
  Finding when the world is deadlocked). Every executed step gets a `tick`, the global order,
  which is part of `--verify`. The Runner implements a Shift as an async generator that yields
  after each step, so the clock owns ordering and drivers never know about each other.
- **Selection:** a change that reaches any route of a multi-user Day selects the whole Day and
  all its Scripts, with the reason "multi-user Day: all N Roles re-run together".

Considered: run-to-block (B1b: a Shift runs until it waits; fewer interleavings, misses
collisions the Planner didn't place in the timeline) and real concurrency between sync points
(raced: different results on different machines).

## D52. Crowd Roles, the http driver, and the Planner for multi-user Days (2026-12-12)

Option C2a, chosen 2026-12-12.

- **Crowd Roles:** `Role.count` (2 to `run.crowdMax`, default 100, never above 500) and an
  optional `arrival.spread`. Each member is a Shift of the Role's Script (`<role>#07/<script>`)
  with `${member.n|id|pad}`, also resolved inside data values. Members arrive after a seeded
  number of turns (default spread count / 2), so the crowd interleaves with the other Roles the
  same way every run. A crowd's members share one world even when run alone. Documented as
  "not load testing" in `docs/multi-user.md`.
- **http driver:** a cookie jar on the base URL with one typed action, `request` (method,
  path, `form` or `json`, expected `status`; default any 2xx/3xx). Redirects are not followed.
  The target check, rate limit and user-agent apply to every request. This adds one action to
  the closed set of D18; `request` steps are refused by the web driver and not exported to
  Playwright. Runs create one driver per kind their Scripts name.
- **Measured** (demo-social, 50 followers over http + 3 UI Roles): 10.7 s per Run, 10/10
  identical (`--verify 10` 95 s), almost all of it the default 10 requests/second rate limit.
- **Planner:** `submit_day` takes several Roles with a timeline (each step names its Role; every
  sync point names steps of the right Roles); `plan_context` lists role-pack collisions whose
  Roles the app has, and rule ids to cite; `submit_invariant` saves rules that probe a GET route
  in the Product Map; `set_crowd` turns a Role into a crowd. `compile_context` works per Role
  and lists the signal/waitFor steps the timeline needs; `submit_script` checks them and replays
  the whole world once every Role has a Script. `next_task` asks for at least one multi-user Day
  when a chosen role pack lists collisions. Role packs gained the demos' collisions and rules
  (`ecommerce-marketplace/charged-equals-recorded`, a `page_admin` Role and a like-wave
  collision in `social-community`, `removed-content-has-no-leftovers`). Pack roles map to app
  Roles by exact id first, then by name or alias.
- **Eval:** recorded sessions for all three demos now end in a multi-user Day that reaches the
  planted collision, graded by its invariant and only in its multi-user world. The first-run
  token budget is 15k (pharmacy 13.3k with the recording, marketplace 11.9k).

Considered: headless browser sessions per crowd member (C2b: no new action, but 50 browser
contexts are slow and heavy) and following redirects in the http driver (hides what the app
answered and doubles requests against the rate limit).

## D53. Studio's multi-window live view (2026-12-12)

Option D3a with D3b as the fallback, chosen 2026-12-12.

- **Model in `live`:** `attachLive(source)` takes only a read-only `RunEventSource` and builds
  the view's state: one panel per Role (status, current step, the sync point it waits for, the
  latest frame), one summary per crowd (members, finished, actions per second, waiting,
  errors), a shared timeline (worlds, sync points with ticks, invariant checks, Findings), the
  invariants' states and the Findings / Needs a look list. Unit-tested on synthetic events.
- **Frames:** drivers gain an optional `screencast` capability; the web driver streams small
  CDP screencast JPEGs. Only when a watcher asks (`frames`, set by Studio and `run --live`),
  at most one frame per 150 ms per Shift with the latest never dropped, plus a still at the end
  of each Shift. Drivers without a screencast send a small capture after each step instead;
  the http driver has no screen, so crowds show as a summary. Frames are events only: never
  stored, never part of a result.
- **New events:** `world:start`/`world:end`, `wait` (a Shift starts waiting for a signal),
  `frame`; `sync` and `invariant` from D50/D51.
- **Studio:** `/live` lists the multi-user Days first and runs the one picked (draft, with
  frames). The server streams raw events, frames, and the model's state (at most every 100 ms)
  over SSE; the page renders with DOM text only, and only that page allows `img-src data:`.
  `run --live [--open]` starts Studio on 4400, waits up to 20 s for the page, runs with the
  same options, and keeps Studio open until Ctrl+C.
- **Same result:** `packages/live/test/same-result.test.ts` runs the marketplace collision with
  and without the live view and frames and compares the `--verify` signature and Findings.
- Function over polish: the design pass is Phase 5. The layout is built to record well (dark,
  large panels, one screen).

Considered: rendering the model in the browser from raw events (logic untested and duplicated)
and per-step screenshots only (D3b everywhere: works on every driver but plays back choppily).

## D54. Rate limits by host: 50 requests/s for your own app, 10/s for public hosts (2026-12-12)

Answers the Phase 4 question on crowd speed (option a).

- With no `rateLimit` in the project file, the limit depends on the host's literal class (the
  same one the target check uses): loopback, private-network and `*.local`/`*.internal` hosts
  get 50 requests per second, public hosts (verified, or listed in `targets.allowedHosts`) keep
  10. Burst stays 20. `rateLimit` in the project file, when present, applies to every host.
- `run.json` records the limit the Run's base host got.
- The limit still only changes timing, never results, and is still shared by every Shift in
  a Run.

Considered: one higher limit for every host (unkind to public staging servers someone else may
share) and no limit for loopback (a runaway crowd could still overwhelm a dev server and turn a
logic test into a load test).

## D55. Triage: one severity rubric, plain summaries, advisory notes (2026-12-12)

- **Severity** comes from one function, `ruleSeverity` (core), first match wins: a broken
  business rule is data-corruption; a guardrail, bot challenge, error, a probe that could not
  run or a UI change is blocked-workflow; a failed text/value/count check is wrong-value;
  something shown that should be hidden (`expect visible: false`) is cosmetic; any other failed
  check on a Script's last step (nothing after it was blocked) is friction; anything else that
  stopped a Shift is blocked-workflow. Deterministic: facts the Runner has, no AI.
- **Summary:** every agent record carries `summary`, one or two sentences built from the
  evidence (who expected what, because of which expectation, what the screen showed, where to
  look). The terminal, Studio and the PR comment use it.
- **AI layer:** the triage brief (1.0.0) with `triage_context`, `bisect_invariant` and
  `submit_triage`, for the user's agent over MCP; `<bin> triage` runs the same brief in built-in
  mode with an API key (CI uses it when the user adds a key secret). Notes: explanation,
  likely cause, `duplicateOf`, and a severity adjustment of -1, 0 or +1 with a required reason.
- **Never flips pass/fail:** notes live in `triage.json` next to `run.json` and never in it.
  The note schema is strict and has no field for a result; tests check that `run.json` and
  `junit.xml` stay byte-identical after triage and that `status`, `passed` and similar keys are
  refused. Every output shows notes as "advisory" beside the rule-based severity, never in
  place of it.

Considered: storing notes inside `run.json` (one file, but an AI tool would then write the
file that decides CI) and letting triage pick any severity (a model could talk a data
corruption down to cosmetic).

## D56. Broken invariants: last steps by default, bisect on request (2026-12-12)

Answers the Phase 4 question on triaging a broken invariant (option a by default, b opt-in).

- Invariant checks in multi-user worlds record the shift clock's `tick`. A broken rule's agent
  record lists each Role's last three steps up to that tick (crowds folded into their Role),
  and the terminal prints them under the rule.
- **Bisect:** `run --bisect`, and the MCP tool `bisect_invariant`, replay the Day's world with
  the rule's probe after every tick. Probes only read, and the interleaving is scheduled, so the
  replay is exact and the first tick where the rule fails names the step that broke it.
  Measured: pharmacy tick 18 (cashier `submit-sale`, 4.0 s), marketplace tick 17 (buyer
  `checkout`, 3.1 s), social tick 105 (a follower's `like` on the removed reply, 43 s for 50
  followers plus the UI Roles).
- Results are cached in `.<slug>/bisect/` by the tool version, the app's git state (HEAD, the
  diff and untracked files), the Day, its Scripts, the invariants and the project file. Outside
  git nothing is cached. Results are saved as `bisect.json` next to the Run's `run.json`.

Considered: binary search over ticks (fewer probes, but needs a reset and a replay per probe;
one replay with a probe per tick is faster on these sizes) and bisecting automatically on
every broken rule (slow Runs by default).

## D57. Citations anchored to the text they cite (2026-12-12)

- A `path:line` citation (code or docs) may carry `quote`: the cited lines' text, trimmed and
  joined (at most 400 characters). `submit_day` and `submit_invariant` add it; `validate
  --fix-citations` adds it to older citations and moves line hints.
- **Resolving:** the quote and the file are compared without whitespace, semicolons, commas
  and parentheses, with all quote marks alike: exactly what formatters change. Found at the
  same lines: ok. Found elsewhere: moved (valid; the nearest match to the hint wins). Not
  found: broken, and only then do `validate` and CI fail.
- **Approval:** for a quoted citation the line hint is not part of the review hash (D39), so
  `--fix-citations` moving hints never unapproves a file. Anchoring an older citation changes
  the hash; `--fix-citations` keeps an approval that was valid just before, because it only
  writes what the cited lines say today. This is the one place a command rewrites
  `approvedHash`; it never approves anything that wasn't approved.
- `validate` now checks invariant citations too.
- **Proved:** `packages/core/test/citations-reformat.test.ts` anchors each demo app's
  citations, reformats the app with Biome under very different settings (indent 4, width 50,
  double quotes, no semicolons, no trailing commas), and finds every citation again; editing a
  cited line breaks it.

Considered: a hash of the cited line plus neighbours (compact, but unreadable in review and
useless once a formatter wraps the line) and re-resolving by a fuzzy diff (could match the
wrong code silently).

## D58. The PR bot: two jobs, one comment, failure clips (2026-12-12)

Answers the Phase 4 questions on failure video (option a, Chromium screencast) and the Phase 5
media question (approach approved 2026-12-12).

- **Clips:** with `--clips` (default in `ci` and `signoff`), each Shift's screencast runs in
  PNG and its last 8 seconds stay in memory; a step the compositor didn't paint gets a capture
  instead. Failed Shifts, and every UI Shift of a world whose business rule broke, get
  `clip.gif`: each distinct screen 0.4 to 1.5 s, the last held 2 s, at most 40 screens. A
  small PNG decoder and GIF encoder in `runner` (median-cut palette, only changed pixels after
  the first frame) keep it dependency-free; the marketplace collision's clips are 17 and 31 KB.
  GIF because GitHub shows it inline in comments; MP4 only plays from user uploads. Clips are
  evidence only: same result with and without (tested). Drivers without a screencast have no
  clip yet; the Playwright-video fallback is for the other browsers, which the web driver
  doesn't run today.
- **Comment:** `prComment` (report) renders one Markdown comment from `run.json`: what ran and
  why (`selection`, now recorded by `run --affected`), Findings with rubric severity, summary,
  clip and details, UI changes with the healing path, Needs a look, approval changes. A hidden
  marker finds it to update in place.
- **Action** (`integrations/github-action`): job 1 (`command: run`, read-only token) restores
  baselines from the base branch's cache (else rebuilds them), runs `run --affected --mode ci
  --clips --start-app`, and writes a bundle (the comment with clip placeholders, the GIFs);
  job 2 (`command: publish`, no PR code) validates the bundle, hosts clips on an orphan assets
  branch for public repositories (one parentless commit per publish, retention 30 days) or
  links the artifact for private ones, sanitizes the Markdown, and creates or updates the
  comment. Fork PRs get comments only through the optional `workflow_run` companion; fork
  clips are linked, not hosted, unless the user opts in. Never `pull_request_target`.
- **API key** (optional secret, job 1 only): `heal` and `triage` in built-in mode. The healed
  Scripts go in the comment as a diff, because GitHub's suggested changes can only touch lines
  the PR already changes.
- **Tested locally:** `integrations/github-action/test/harness.test.mjs` runs both jobs on two
  PRs against a fake GitHub API.

Considered: `pull_request_target` with a checkout of the PR (the classic way to leak a write
token to a fork), a third-party image host (a new service and account for every user), and
MP4 via a bundled ffmpeg (about 70 MB and GPL).

## D59. A PR whose only failures are UI changes passes the check (2026-12-12)

With a baseline, a missing element that has a lookalike is "UI changed" (D43). When every
failure in a Run is that, the Action's run job exits 0 and the comment's headline says "the UI
changed, N steps to heal", listing the steps not checked after each one. `fail-on-ui-change:
true` makes it fail instead. `run` itself still exits 1 (the Run did not pass), so local and
agent use are unchanged.

Considered: always failing (a pure rename would block merging until someone heals) and passing
silently (steps after the renamed element went unchecked).

## D60. Demo mode for recordings (2026-12-12)

- `--demo` anywhere on a command line (or `<PREFIX>_DEMO=1`, which `--demo` sets for child
  processes and Studio) turns every line the CLI prints, every Studio page and every live event
  into recording-safe text: paths under the repository become relative, the home folder
  becomes `~`, the OS user and the git user become "you", and e-mail addresses become
  `you@example.com`. Display only; files and results are untouched. Frames are image data and
  pass through unchanged.
- `studio --demo --open` and `run --live --demo --open` open Studio in a clean Chromium app
  window (fresh profile, no address bar, extensions or bookmarks) at 1920x1080 with device
  scale 1. `studio --theme light|dark` fixes one theme on every page.
- `--pace <ms>` (run, and Studio for the Runs it starts) waits after each step of the shift
  clock. The order is the clock's, so the result can't change; a test runs the marketplace
  collision with and without pacing and compares the `--verify` signature and Findings.
- `pnpm demo:reset` restores each demo's `src`, spec folder and export folder to the
  committed state (and removes untracked files there), deletes its state folder, and calls the
  reset hook of each demo app that is running. It never touches anything outside
  `examples/demo-*`; `--dry-run` lists what it would do. A root script rather than a CLI
  command, because the demos are this repository's examples, not part of the product.

Considered: a demo mode that rewrites paths in stored files too (results would differ between
recording and normal runs) and pacing by slowing the browser (Playwright `slowMo` changes
timing inside a step and could change what an app shows).

## D61. Design tokens, and the polish pass (2026-12-13)

Direction picked 2026-12-13: "Signal" for the live view (dark-first, dense, a control room)
and "Neutral pro" for the report (balanced light and dark, medium density). System fonts only:
no font files to ship, and nothing to download at run time.

- **One file:** `packages/spec/src/design.ts` holds both themes' colors, type, spacing, radius,
  motion, the placeholder mark (an SVG), severity labels and PR-comment marks, and the terminal
  symbols and colors. Studio's CSS is generated from it (`tokensCss`), the report and live view
  share one base stylesheet, the PR comment and the terminal read their symbols from it. A
  rebrand is this file plus `pnpm rename-product`; README screenshots (`docs/images/`) are
  re-shot after a rename.
- **Checked:** every text color meets WCAG AA (4.5:1) on every background in both themes, and
  the focus ring 3:1 (`packages/spec/test/design.test.ts`). Keyboard: a skip link, labelled
  navigation, a visible focus ring on every control, no click-only elements; Tab order checked
  with Playwright on both pages. User text is wrapped in `<bdi>` so Arabic lays out right to
  left inside English pages. `prefers-reduced-motion` turns transitions off. Layout checked at
  1920x1080 and 1366x768 in both themes (screenshots kept outside the repository).
- **Report:** a section nav, a headline that says what broke in a few words, summary cards,
  Findings with rubric severity, plain summary, where to look, triage notes as advisory, copy
  buttons for the repro command and for the agent, and the failure clip; then Needs a look,
  business rules, and Days grouped by their first Role.
- **Live view:** Role panels with live screens (two columns, three past four panels), a crowd
  counter, a swimlane of every Role's steps on the shift clock with sync points and broken
  rules marked, business rules as status lights that pulse once when they change, a timeline
  and Findings. Studio-started Runs keep failure clips so the report can show them.
- **Terminal:** one symbol per meaning, colored by symbol with the 16 basic ANSI colors
  (readable in light and dark terminals), off with `NO_COLOR`, `--no-color` or when output isn't
  a terminal. Quiet by default: crowd members fold into one line, evidence paths, traces and
  step notes need `--verbose`, and a Findings section gives each one its severity and plain
  summary. The social like wave went from 213 lines to 24.

Considered: a bundled variable font (identical on every machine, but a file to ship and keep
licensed) and a CSS framework (a build step and a dependency, against D37).

## D62. Cleanup never leaves its own folder and never follows a link (2026-12-13)

After a baselines rebuild emptied a linked `node_modules` (a recursive `fs.rm` follows Windows
junctions), every folder deletion goes through `removeOwned(target, within)` in core: the target
must be strictly inside the folder the caller owns (its temp folder, its state folder, its demo
folder), or the call is refused; links and junctions are unlinked, never followed; read-only
files are made writable first. The baselines worktree is removed this way and then
`git worktree prune` forgets it. `exit-check.mjs` now only accepts a work folder under the
system temp folder, since it empties it first.

Tests: `packages/core/test/remove.test.ts` (junctions and symlinks to outside folders survive,
paths outside or equal to the owned folder are refused) and `no-raw-delete.test.ts`, which
fails on any recursive `rm`/`rmSync` or `git worktree remove` in source code.

## D63. Direction D: Plex type, quiet colors, and Studio as a navigable app (2026-12-13)

Supersedes D61's direction ("Signal" / "Neutral pro", system fonts) and its report and live
layouts. The tokens stay in `packages/spec/src/design.ts`; D61's other rules (one file, AA
checked, keyboard, `<bdi>`, reduced motion) stand.

- **Look:** IBM Plex Sans, Plex Mono and Plex Sans Arabic, bundled as five subset woff2 files
  (164 KB, SIL OFL 1.1, `apps/studio/assets/fonts/`, credited in NOTICE) and served by Studio
  itself: nothing is downloaded at run time. Ink is the only accent; color means status.
  Body 14/20, small 12/16, mono never below 12 px (a test checks the stylesheet). Radius by
  role: 2 chips and bars, 4 controls, 6 panels. No shadows, no pills, no emoji in Studio.
- **Navigation:** a sidebar (Runs, Days, Roles, Business rules, Recordings, Approvals with
  counts; search; "Live now" during a Run), breadcrumbs, back/forward, a run switcher, and a
  URL for every page: `/runs/<id>` and its `findings/<F1>`, `timeline`, `days`, `shifts/<id>`,
  `output`; `/days/<id>`, `/scripts/<id>`, `/roles/<id>`, `/rules/<id>`, `/recordings/<id>`,
  `/approvals`, `/search`. `/` opens the latest Run. Lists sort and filter from the query
  string, so a link keeps them; every row links somewhere. Keys: `/`, `j` `k`, Enter, `g` +
  letter, `[` `]`, `t`, `y`, `x`, `?`, Esc (2 KB of script; every page works without it).
- **Findings:** one Finding per broken business rule in a Day, with every checkpoint that
  caught it listed inside (F1, F2 ...). Presentation only: run.json, the agent report and the
  PR comment are unchanged, and nothing about pass/fail moves.
- **The shift clock** supports the page: compact on the Run overview, a full timeline page with
  zoom buttons, From/To fields, jumps to sync points, a whole-Day minimap and a table of the
  same steps. No text inside bars: labels sit in a strip above them on the timeline page, cut
  to the bar's width, and sync point names are in words under the chart.
- **Live view:** one bar for status and controls, the clock above, Role screens two by two,
  each crowd as a grid of squares (done, acting, waiting, failed), business rules and the
  latest steps on the side.
- **Approvals** gets its own page with bulk approve/reject (same token, same git user, same
  `approve`/`reject` as before), and review forms send you back to the page you came from (a
  path on Studio only).

Considered: keeping the single long report page (no stable links to a Finding or a Day), a
client-side router (a framework and a build step, against D37), and @fontsource packages for
the fonts (the same files through three npm dependencies).

## D64. One terminal module: progress, quiet summaries, what/why/fix errors, --json (2026-12-13)

Extends D61's terminal rules; the approved look is direction A's (a dark block, ✓/✗ first,
aligned columns, a `next:` hint).

- **One module** (`apps/cli/src/term.ts`) decides once per invocation: terminal or not
  (`CI` and pipes are not), color (off with `NO_COLOR`, `--no-color`, or no terminal; on with
  `FORCE_COLOR`), Unicode or ASCII (`--ascii`, `TERM=dumb`, the old Windows console), width,
  and `--json`. Commands print plain lines with the status symbol first; the module colors them
  and swaps symbols for ASCII (✓ ok, ✗ x, ⇄ <>, ├ |-, spinner -\|/). Symbols and their ASCII
  forms live in `design.ts`.
- **Progress:** on a terminal, `run` draws one live region on stderr from the same read-only
  live model Studio uses (D53): the Day, the tick, Shifts done, each Role as a tree with one
  spinner, a crowd as counts, and any broken rule. It redraws in place, clears before anything
  else prints, and is gone when the Run ends. In CI and pipes each Day prints one line on stderr
  when it finishes; no spinner, no escape codes.
- **Summary:** one line per Day that went wrong, its Findings under it (one per broken rule,
  every checkpoint listed, as in Studio), failed Shifts with the failing step, the passing Days
  folded into one line, a verdict with time and "AI calls 0", and the one next command worth
  running. Fits 80 columns (tested); wider terminals get the passing Days by name and the
  output folder. `--verbose` adds the steps before each break, evidence, traces and every crowd
  member. Results, run.json and the agent report are unchanged.
- **Errors** say what happened, why, and the commands that fix it. `run nope` (no such folder)
  no longer prints a Node stack trace. Exit codes: 0 passed, 1 a rule broke or a check failed,
  2 usage or setup problem, 3 the app could not be reached (the state reset found nothing at
  baseUrl), 4 a bug inside the tool (the stack with `--verbose`).
- **`run --json`** prints one object on stdout (status, exit code, Days, Findings as grouped
  above, Needs a look) and nothing else; demo mode scrubs it like every other line.

Considered: a terminal UI library (Ink, listr2, ora): each a dependency for what is a few
dozen lines of ANSI here; and a full-screen terminal live view (proposed separately, not built).
