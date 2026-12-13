---
"@shakedown-dev/core": minor
"@shakedown-dev/runner": patch
"@shakedown-dev/drivers": patch
---

Cleanup only ever deletes inside its own temp or state folders and never follows a link, so a
linked `node_modules` in a baselines worktree can't be emptied.
