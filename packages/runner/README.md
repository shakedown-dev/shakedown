# @shakedown-dev/runner

The deterministic engine. It runs Scripts as Shifts through the driver interface (`@shakedown-dev/drivers`; today the `web` adapter on Playwright Chromium) and decides pass/fail. It never calls an LLM and never uses perception.

Before any browser opens it:
1. validates the files,
2. applies the **review gate** for the run mode (`draft` runs unapproved files and labels the Run draft; `ci` needs approval unless `allowUnapproved`, which is recorded; `signoff` always needs approval),
3. resolves `${data.*}` values,
4. runs the **target check** from `@shakedown-dev/core`.

Each Shift starts from a **state reset** (the Project's `reset` hook) in a fresh browser context. That context uses the Shakedown user-agent, fixed locale/timezone/viewport, and a per-host **rate limiter** shared across Shifts. Main-frame navigation to unverified public hosts is blocked. **CAPTCHA / bot-challenge pages stop the Shift** with a Finding.

Evidence goes to `.shakedown/runs/<run-id>/`:

```
run.json  junit.xml
shifts/<role>--<script>/trace.zip
shifts/<role>--<script>/steps/<nn>-<step>/screenshot.png | dom.html | console.jsonl | network.jsonl
```

These files follow the screenshot policy (`all | issues | none`) and the evidence policy (`full | failures | none`). Secrets are redacted from logs, DOM snapshots and the trace zip, including form bodies and input values.

`verifyRuns(options, n)` reruns n times and compares each step's (status, failed check).

Steps emit `step:start`, `step:end` and `step:result` (plus run/shift/finding events) on a `RunEventBus`; subscribers only read.

Tests need Chromium: `pnpm --filter @shakedown-dev/drivers exec playwright install chromium`.
