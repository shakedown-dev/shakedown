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
