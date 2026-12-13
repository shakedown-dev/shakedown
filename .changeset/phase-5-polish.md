---
"@shakedown-dev/spec": minor
"@shakedown-dev/studio": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/report": minor
"@shakedown-dev/cli": minor
---

A design pass on everything people see. Studio's report and live view are rebuilt on one
design-token file, in light and dark, keyboard usable and WCAG AA. The live view gets a
swimlane of every Role's steps on the shift clock and business rules as status lights. The
terminal is quiet by default (crowds fold into one line, `--verbose` for paths and traces),
colored by status, and respects `NO_COLOR`.
