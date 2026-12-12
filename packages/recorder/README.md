# @shakedown-dev/recorder

Records a person using the app as one Role (decision S11, D49) and turns the recording into
something useful:

- **Record:** `shakedown record --role <role> [--app <url>]` opens a browser. Use the app as that
  Role. The toolbar's **Check this** button (or Alt+Shift+C on the hovered element) marks a value
  as expected; **Stop** ends the recording. Saved to `shakedown/recordings/<id>.yaml`.
- **What is kept:** step intent (typed actions on stable targets: `data-testid`, else a unique
  role + accessible name), the accessibility info around each target, and the screen diff after
  each step. Never coordinates, never anything typed into a secret field (stored as a
  `${data.*}` reference). Values typed that match the Project's `data` become references too.
- **Marked vs observed:** marked values are checks, cited as `recording` and treated as
  confirmed. Everything else the screen showed is stored as `observed` only, never as an
  expectation, because the app may already be wrong.
- **Replay:** `shakedown recording replay <id>` writes a one-Role Day and Script (drafts) and
  verifies them 10 times. MCP: `replay_recording`.
- **Teach:** `get_brief { id: plan | compile, recordings: [ids] }` includes them as worked
  examples; `plan_context` and `compile_context` list a Role's recordings.
- **Extend:** `get_brief { id: extend, recordings: [ids] }` asks the agent for a normal day, a
  busy day, edge cases and collisions built on the recorded flow.
- **MCP:** `list_recordings`, `get_recording` (compact; ≈700 tokens for the pharmacy cashier
  sale), `replay_recording`.

AI side: may use `perception`; never imported by the deterministic packages. The browser part
(capture script, toolbar) lives in `@shakedown-dev/drivers` behind the driver-neutral
`captureHuman` capability.
