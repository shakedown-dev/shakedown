# Integrations

Shakedown works from any coding agent that speaks MCP. Nothing here is published yet: until it
is, replace `npx -y @shakedown-dev/cli` with `node <path-to-repo>/apps/cli/dist/bin.js` (run
`pnpm install && pnpm build` first).

| Agent | MCP setup | Loop instructions | Verified |
|---|---|---|---|
| Claude Code | plugin in [`claude-code/`](claude-code/) (MCP server + skill), or `claude mcp add shakedown -- npx -y @shakedown-dev/cli mcp` plus [`snippets/CLAUDE.md`](snippets/CLAUDE.md) | the skill, or the snippet in `CLAUDE.md` | yes, Claude Code 2.1.346: `claude plugin validate`, local install, skill and MCP server listed, MCP handshake; `claude mcp add ...` reports Connected |
| Codex CLI | `codex mcp add shakedown -- npx -y @shakedown-dev/cli mcp` | [`snippets/AGENTS.md`](snippets/AGENTS.md) appended to `AGENTS.md` | steps below, not run here |
| Cursor | `.cursor/mcp.json` (below) | [`snippets/cursor/shakedown.mdc`](snippets/cursor/shakedown.mdc) copied to `.cursor/rules/` | steps below, not run here |
| Antigravity | MCP servers panel, raw config (below) | [`snippets/antigravity/shakedown.md`](snippets/antigravity/shakedown.md) copied to `.agent/rules/` | steps below, not run here |

Cursor and Antigravity take the same `mcpServers` entry:

```json
{ "mcpServers": { "shakedown": { "command": "npx", "args": ["-y", "@shakedown-dev/cli", "mcp"] } } }
```

## Checking a setup (any agent)

Use `examples/demo-marketplace` (it has Days and Scripts) and its dev server
(`pnpm --filter @shakedown-dev/demo-marketplace dev`, port 4320).

1. Add the MCP server and the rules file as in the table, in `examples/demo-marketplace`.
2. Start the agent there and ask: *"Which Shakedown tools do you have?"* Expect 35 tools,
   including `run_affected`, `heal_script` and `request_approval`.
3. Ask: *"Raise the flat shipping fee to 5.99."* Expect the agent to call `run_affected`
   after the change without being told (the rules file), and the result to name
   `buyer-normal` and `buyer-busy` with a reason through `SHIPPING_CENTS` → `shipping`.
4. Expect a Finding on `buyer-normal` (its shipping and total expectations cite the old fee).
   Since that is the change you asked for, expect the agent to update the Day with
   `submit_day`, call `request_approval`, and tell you, rather than edit checks silently or
   undo your change.
5. Undo with `git checkout examples/demo-marketplace`.

Codex: also check `codex mcp list` shows `shakedown`. Cursor: Settings → MCP shows `shakedown`
with a green dot and the rule under Rules. Antigravity: the rule appears under Customizations →
Rules, and the server under MCP servers.

## Keep approvals human

The skill and every snippet tell the agent never to run `approve`, `reject` or `confirm`. Add a
deny rule for those commands in the agent's own settings as well (Claude Code project settings,
Codex rules, Cursor and Antigravity command deny lists): the exact entries are in
[`docs/agents.md`](../docs/agents.md#what-actually-guards-approvals-pull-request-review). The
real guard is pull-request review: CI lists every approval change in its own section, and
`shakedown init --codeowners <team>` makes someone own the spec folder.
