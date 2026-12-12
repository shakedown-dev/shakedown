# Claude Code plugin

The MCP server (`shakedown`) plus a skill that teaches the agent loop: after changing a user flow,
run the affected checks, fix Findings, report "Needs a look" items, heal Scripts after UI
renames, and request approval for new Days and Scripts.

Not published yet. To try it from a checkout of this repository:

```sh
pnpm install && pnpm build
claude plugin marketplace add ./integrations        # adds the "shakedown-local" marketplace
claude plugin install shakedown@shakedown-local
```

Start Claude Code in your app's repository and ask it to change a flow; the skill runs the loop.
Remove it with `claude plugin uninstall shakedown@shakedown-local` and
`claude plugin marketplace remove shakedown-local`.

`bin/mcp.mjs` uses the local build when the plugin sits in a checkout, and `npx` otherwise.
