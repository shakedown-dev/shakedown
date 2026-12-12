---
"@shakedown-dev/spec": minor
"@shakedown-dev/core": minor
"@shakedown-dev/report": minor
"@shakedown-dev/export": minor
"@shakedown-dev/mcp": minor
---

Every product name now comes from `PRODUCT` in `@shakedown-dev/spec`, so the working name can be
changed with `pnpm rename-product`. run.json's `shakedownVersion` field is now `toolVersion`,
the exported Playwright fixture is `appReset`, and `createShakedownServer` is `createMcpServer`.
