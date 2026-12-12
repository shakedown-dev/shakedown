---
"@shakedown-dev/cli": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/select": minor
"@shakedown-dev/report": minor
---

CI lists every approval change since the PR's base in its own section ("Approved in this PR:
2 Days, 1 Script, by ...") and in run.json. `init` offers a CODEOWNERS entry for the spec
folder (`--codeowners` writes it). The agent rules say never to run approve, reject or confirm.
