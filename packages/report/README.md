# @shakedown-dev/report

The output format of a Run.

- `RunResult`: the `run.json` manifest. It holds options (including whether `--allow-unapproved` was used), Shifts, per-step results with evidence paths, and Findings.
- `toJUnit(run)`: JUnit XML with one testsuite per Shift and one testcase per step, for CI.
- `writeRunOutputs(dir, run)`: writes both files.

HTML reports and the sign-off pack come in Phase 4. Deterministic; never calls an LLM.
