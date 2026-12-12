# Using Shakedown from your coding agent

Shakedown is agent-first: your coding agent (Claude Code, Antigravity, Cursor, Codex and
others) does the reasoning on the plan you already pay for. Shakedown gives it task briefs and
deterministic tools over MCP, validates what it submits, and saves reviewable files. In this
mode Shakedown makes no model calls and never sees your credentials.

## Add the server

Run these in your app's repository. Shakedown is not on npm yet: until it is, replace
`npx -y @shakedown-dev/cli` with `node /path/to/shakedown/apps/cli/dist/bin.js`.

**Claude Code**

```sh
claude mcp add shakedown -- npx -y @shakedown-dev/cli mcp
```

**Codex CLI**

```sh
codex mcp add shakedown -- npx -y @shakedown-dev/cli mcp
```

**Cursor**: `.cursor/mcp.json` in the repo (or `~/.cursor/mcp.json`):

```json
{ "mcpServers": { "shakedown": { "command": "npx", "args": ["-y", "@shakedown-dev/cli", "mcp"] } } }
```

**Antigravity**: open the MCP servers panel, choose to edit the raw config, and add the same
`"shakedown"` entry under `mcpServers`.

The server works on the folder it is started in; pass `--repo <dir>` to point it elsewhere.

Ready-made loop instructions for each agent (a Claude Code plugin with a skill, and `CLAUDE.md`,
`AGENTS.md`, Cursor and Antigravity rules) are in [`integrations/`](../integrations/README.md).

## Then ask

> Shake down this app.

The agent calls `next_task`, which walks it through setup (`init_project`), Discovery, planning
and compiling, then runs the Scripts (no AI) and reports. Files land in `shakedown/` as drafts
for you to review; run state goes to `.shakedown/` (add it to `.gitignore`).

## What it costs your plan

Every tool result ends with its size, e.g. `[shakedown: 812 chars ≈ 203 tokens]`, and is
recorded in `.shakedown/agent-ledger.jsonl` by task (setup, discover, plan, compile, run).
Tools return compact text: a short view of the screen with refs, then only diffs after each
batch of actions; images only when asked.

## Guardrails

The tools follow the same rules as a Run: only local, private or verified hosts; the Shakedown
user-agent and rate limit; no CAPTCHA solving. `read_file` never returns secrets files, and
every result is redacted.

## The agent loop

After changing a user flow, the agent calls `run_affected`: Shakedown reads the git diff, picks
the Days and Scripts the change can affect (and says why), runs them with no AI, and returns one
compact record per issue:

- **Finding**: the app is wrong; the expected value cites its source. Fix the app, run again.
- **Needs a look**: the expected value cites nothing and no human confirmed it. Don't change the
  app for it; tell the user.
- **UI changed** (drift): a step's element is gone. If it was renamed or moved, call
  `heal_script`, then `submit_script_patch` with only the target changed. The healed Script is
  a draft until a human approves it.

In the terminal: `shakedown run --affected [--base main]`.

## Approval stays human

Agents can never approve a Day or Script. The agent calls `request_approval`, which records
the ask and returns where you review: Studio's report page (`shakedown studio --open`, with
Approve/Reject buttons) or the terminal:

```sh
shakedown approve <day-or-script ids...>     # records your git user and the content hash
shakedown reject <ids...> --reason "..."
shakedown confirm <day> [expectation ids...] # expected values that cite no source
```

Any later edit to an approved file turns it back into a draft, so `ci` refuses it until
someone approves the new content.

## Checking a first run with a real agent

The automated eval replays recorded agent sessions (no model). To time a real first run on a
subscription, with no API key:

```sh
pnpm build
pnpm --filter @shakedown-dev/demo-marketplace dev           # terminal 1: app on :4320
cd examples/demo-marketplace
claude mcp add shakedown -- node <path-to-repo>/apps/cli/dist/bin.js mcp
claude                                                       # then: "Shake down this app."
```

Time it from the prompt to the report. Afterwards `.shakedown/agent-ledger.jsonl` holds the size
of everything Shakedown returned, by task, and `shakedown studio --open` shows the report. Then
`node <path-to-repo>/apps/cli/dist/bin.js` runs everything again with no AI. Delete
`examples/demo-marketplace/shakedown/` and `.shakedown/` to start over.
