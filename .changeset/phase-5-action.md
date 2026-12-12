---
"@shakedown-dev/report": minor
"@shakedown-dev/mcp": minor
"@shakedown-dev/github-action": minor
---

A GitHub Action and one PR comment that updates in place: what ran and why, Findings with
severity, summary and an inline failure clip, UI changes with their healing path, Needs a look
and approval changes. Two jobs keep the pull request's code away from any write token; fork
PRs never see secrets. With an optional API key it triages and heals in built-in mode.
