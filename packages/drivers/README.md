# @shakedown-dev/drivers

One interface for every surface the Runner drives. See `src/types.ts` for the contract and the rules every adapter follows.

- `web`: Playwright (Chromium today), one fresh browser context per Shift, pinned locale, timezone, viewport and color scheme, optional fixed clock, per-request target policy and rate limit, Playwright traces scrubbed of secrets.
- `android`, `ios`, `windows`, `macos`: planned for the devices track, behind the same interface.

Targets are `{ testid }` or `{ role, name }` on every surface; the interface docs map them to each platform (data-testid, resource-id, accessibilityIdentifier, AutomationId, AXIdentifier).

Drivers are deterministic and never call an LLM. `tree()` returns the structured tree that AI packages (through `perception`) use; the Runner never reads it.

Tests need Chromium: `pnpm --filter @shakedown-dev/drivers exec playwright install chromium`.
