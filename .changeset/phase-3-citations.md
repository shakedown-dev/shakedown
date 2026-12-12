---
"@shakedown-dev/spec": minor
"@shakedown-dev/core": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/report": minor
"@shakedown-dev/planner": minor
"@shakedown-dev/compiler": minor
"@shakedown-dev/rolepacks": minor
"@shakedown-dev/cli": minor
"@shakedown-dev/studio": minor
---

Day steps carry expectations that cite their source (code line, test, docs, role-pack rule),
checked to exist. A failing check on an uncited, unconfirmed expectation is reported as
"Needs a look", never as a Finding, until a human confirms it (`confirm` or Studio).
