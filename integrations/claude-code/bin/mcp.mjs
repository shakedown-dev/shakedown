#!/usr/bin/env node
// Starts the MCP server for the plugin. Inside a checkout of the repository it uses the local
// build (apps/cli/dist/bin.js, run `pnpm build` first); otherwise it runs the published CLI with
// npx. The server works on the folder Claude Code was started in.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const local = fileURLToPath(new URL('../../../apps/cli/dist/bin.js', import.meta.url));
const win = process.platform === 'win32';
const [cmd, args] = existsSync(local)
  ? [process.execPath, [local, 'mcp']]
  : [win ? 'npx.cmd' : 'npx', ['-y', '@shakedown-dev/cli', 'mcp']];
const child = spawn(cmd, args, { stdio: 'inherit', shell: win && cmd !== process.execPath });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
