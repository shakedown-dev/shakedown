---
"@shakedown-dev/cli": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/report": minor
"@shakedown-dev/spec": minor
---

The terminal is redesigned (D64): a live progress region while `run` works, a short summary
grouped by Day with one Finding per broken rule and a `next:` hint, errors as what/why/fix
with exit codes 2 (usage), 3 (app unreachable) and 4 (internal), `--ascii`, and `run --json`.
