# healer

Healing in the agent loop (docs/decisions.md D43). When a Run reports that a step's element is
gone (kind `drift`: the UI changed, not the app's behaviour), `heal_script` gives the coding
agent the broken step, the Script around it and the screen diff since the Script last passed.
`submit_script_patch` accepts only target changes (and added `waitFor` steps), shows the diff,
saves the Script as a draft that needs a human approval, and replays it. No model calls.
