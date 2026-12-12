---
"@shakedown-dev/select": minor
"@shakedown-dev/report": minor
"@shakedown-dev/runner": minor
"@shakedown-dev/healer": minor
"@shakedown-dev/mcp": minor
"@shakedown-dev/cli": minor
"@shakedown-dev/core": minor
"@shakedown-dev/spec": minor
"@shakedown-dev/compiler": minor
---

The agent loop: `run --affected` and MCP `run_affected` run only what a git change can affect and
say why; MCP results are compact, agent-readable records per Finding and "Needs a look" item;
UI drift is detected and healed with `heal_script` / `submit_script_patch` (target-only patches,
saved as drafts that need approval).
