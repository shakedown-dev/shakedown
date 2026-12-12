# @shakedown-dev/discovery

Discovery, agent-first. Shakedown supplies:

- **Pattern-based scanners** (`scanRepo`): routes with the roles their handlers check, roles, data model, existing tests (unit / integration / e2e) and docs, for common JS/TS, Python, Ruby and PHP frameworks. Every finding has a `file:line` source and is marked `static`.
- **The `discover` brief** and its tools: `scan_repo`, `read_file` (redacted, never secrets files) and `submit_product_map`.

The reasoning (app description, features by user goal, role names, role packs) is done by the user's coding agent over MCP, or by the built-in loop with an API key. It submits only its additions; Shakedown merges them with the static scan, marks them `ai`, validates and saves `shakedown/product-map.yaml`. This package makes no model calls.
