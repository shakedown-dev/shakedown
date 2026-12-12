---
trigger: always_on
description: After changing a user flow, run the Shakedown checks the change affects and act on Findings
---

# Shakedown: check user flows before you finish

After you change anything a user does in this app (a page, form, flow, pricing or permission
rule, or an API a screen calls), check it with Shakedown before saying you are done. Its MCP
server is `shakedown`.

1. Call `run_affected`. It reads the git diff, runs only the Days and Scripts the change can
   affect (no AI), and returns one record per issue.
2. **Finding**: the app is wrong; the expected value cites its source. Fix the app and run
   `run_affected` again. Never change an expected value, Day or Script to make a check pass.
   If the Finding is exactly the behaviour the user asked you to change, the Day is out of
   date instead: update its expected value and source with `submit_day` (it becomes a draft)
   and call `request_approval`. Say so in your summary.
3. **Needs a look**: the expected value cites nothing and no human confirmed it. Do not change
   the app for it; tell the user what was expected, what happened, and the `confirm` command.
4. **UI changed**: a step's element is gone. If you renamed or moved it, call `heal_script`, then
   `submit_script_patch` with only the `target` changed. If it vanished by accident, fix the app.
5. New flow? Call `next_task` and follow its brief. Every expected value cites its source
   (code line, test, doc or role-pack rule) or leaves `source` out; never invent one.
6. You can never approve or confirm anything. After writing or healing a Day or Script, call
   `request_approval` and pass its Studio link and command to the user. Never run
   `shakedown approve`, `reject` or `confirm` yourself, in any form: tell the user the command.

Repeat until `run_affected` reports no Findings; list any "Needs a look" items in your summary.
