# @shakedown-dev/mcp

The MCP server for coding agents (`shakedown mcp`, stdio). It exposes task briefs and deterministic tools; the agent reasons, Shakedown validates and saves. No model calls.

- Guided job: `next_task` works out the next step from the project files and returns its brief.
- Setup and app: `init_project`, `app_start`, `app_status`, `app_stop`.
- Discovery: `scan_repo`, `read_file`, `submit_product_map`.
- Screens (perception ladder): `screen_open`, `screen_look`, `screen_query`, `screen_act` (batched typed actions, one diff back), `screen_crop`, `screen_screenshot`, `screen_close`.
- Files and runs: `validate_yaml`, `run_scripts`, `report`, `export_playwright`.

Every result is redacted and measured; sizes go to `.shakedown/agent-ledger.jsonl` by task. `allTools()` is transport-agnostic, for the built-in loop too. Setup per agent: [docs/agents.md](../../docs/agents.md).
