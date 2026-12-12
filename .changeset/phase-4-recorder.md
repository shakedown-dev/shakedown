---
"@shakedown-dev/cli": minor
"@shakedown-dev/recorder": minor
"@shakedown-dev/drivers": minor
"@shakedown-dev/spec": minor
"@shakedown-dev/core": minor
"@shakedown-dev/mcp": minor
"@shakedown-dev/planner": minor
"@shakedown-dev/compiler": minor
---

The Recorder: `record --role <role>` captures a person using the app as step intent, with
"Check this" marks as confirmed checks and everything else as observed context. `recording
replay <id>` turns it into a draft Day and Script and verifies them 10 times. Agents read
recordings with `list_recordings` / `get_recording` and pass their ids to the plan, compile
and new extend briefs.
