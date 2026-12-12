---
"@shakedown-dev/core": minor
"@shakedown-dev/report": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/triage": minor
"@shakedown-dev/mcp": minor
"@shakedown-dev/cli": minor
---

Triage. Every Finding gets a severity from one fixed rubric and a plain-language summary built
from its evidence. A broken business rule shows each Role's last steps before the check;
`run --bisect` (and the MCP tool `bisect_invariant`) replays a multi-user Day with a probe after
every step to name the exact step that broke it, cached by the app's state. Your coding agent
can explain Findings with the new triage brief (`triage_context`, `submit_triage`), or
`triage` does it in built-in mode with an API key. Notes are advisory and saved apart from the
Run: pass/fail never changes.
