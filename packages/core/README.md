# @shakedown-dev/core

Shared building blocks for the deterministic side of Shakedown.

- **Project loader:** `loadProject(dir)` loads and validates a Shakedown folder.
- **Run events:** `RunEventBus`, a small typed emitter (`run:*`, `shift:*`, `step:start|end|result`, `finding`). Subscribers get frozen copies and can't affect the Run.
- **Guardrails** (used by the runner before any browser opens):
  - `checkTarget`: loopback, private IP literals, `.local`/`.internal` and `targets.allowedHosts` pass. Any other host must prove ownership via `/.well-known/shakedown.txt` or a `shakedown-verification=<token>` DNS TXT record. Results are cached per host.
  - `HostRateLimiter`: per-host token bucket shared across all Shifts.
  - `userAgent()`: `Shakedown/<version> (+https://github.com/shakedown-dev/shakedown)`.
  - `detectChallenge`: spots CAPTCHA and bot-challenge pages so the Shift stops. It never solves or bypasses them.
- **Findings and severity rubric**, **redaction** of secrets.
- **Boundary test:** `test/boundaries.test.ts` fails if a deterministic package reaches an AI package or LLM SDK.

No AI dependencies, ever.
