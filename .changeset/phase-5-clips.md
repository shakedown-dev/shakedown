---
"@shakedown-dev/drivers": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/report": minor
"@shakedown-dev/cli": minor
---

Failure clips: with `--clips` (default in ci and signoff modes) every failed Shift, and every
UI Shift of a multi-user Day whose business rule broke, gets `clip.gif`: its last seconds,
each screen shown long enough to read, ending on the final screen. Watching only; results are
the same with and without it. `run --start-app` starts the app with `app.start` when nothing
answers and stops it afterwards. run.json records what ran and why for `run --affected`.
