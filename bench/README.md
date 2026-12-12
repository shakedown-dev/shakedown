# Benchmark harness (v1)

Fixed tasks on the demo apps (`tasks.yaml`), a pluggable list of tools (`tools/*.yaml`), and
per run: tokens used by the host agent, cost, time and success (decision D46). Add a tool by
adding a YAML file: its MCP servers, the tools the agent may use, and a line of instructions.

| Tool | How the agent uses it |
|---|---|
| `shakedown` | this repo's MCP server; the app copy keeps its Days and Scripts |
| `playwright-mcp` | `npx -y @playwright/mcp@latest --headless` |
| `agent-browser` | the `agent-browser` CLI through Bash (install it once, below) |

## Shakedown's side without a model (what CI can run)

```sh
pnpm install && pnpm build
node bench/run.mjs --replay
```

Replays a recorded agent session per task (`recorded/*.yaml`) over MCP: no model, no key.
It reports Shakedown's tool output size (estimated tokens) and time, and checks the recorded
answer against the task's success rules. Last run (2026-12-12, this machine):

| task | tool output tokens (est.) | seconds |
|---|---|---|
| market-last-stock | 786 | 7.4 |
| pharmacy-bulk-total | 223 | 6.3 |
| market-verify-change | 409 | 15.1 |

## The full comparison (real model, your machine)

Real runs drive your own Claude Code CLI (`claude -p`), logged in as you, with one fixed model
for every tool. The harness never handles credentials.

> **The `claude -p` runner is for the maintainer's own local runs only.** It is not, and will
> never become, a product feature: Shakedown itself never runs on a Claude subscription or
> OAuth login. **Published numbers** come from a fixed model called through an API key
> (built-in mode's API-key-only adapter), so anyone can reproduce them with their own key.

1. Once: `pnpm install && pnpm build`, `pnpm --filter @shakedown-dev/drivers exec playwright install chromium`,
   and for agent-browser `npm install -g agent-browser && agent-browser install`.
2. Check the commands without spending anything:
   `node bench/run.mjs --dry-run --model claude-sonnet-5-5`
3. Run everything, three times each (9 tasks × tools × 3):
   `node bench/run.mjs --model claude-sonnet-5-5 --repeat 3`
   Narrow it with `--tools shakedown,playwright-mcp` or `--tasks pharmacy-bulk-total`.
4. Results: `bench/results/<timestamp>/summary.md` (one row per run) and `results.jsonl` (with
   full usage, the first 400 characters of each answer, turns and cost from Claude Code).

Notes: "host tokens" is input + output + cache creation + cache reads as Claude Code reports
them; cost is Claude Code's own `total_cost_usd`. Each run starts from a fresh git copy of the
app and a fresh app server; tasks with a `patch` run the patched app from source. Publish
losses as well as wins.
