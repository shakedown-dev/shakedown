import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  AppProcess,
  type AppStatus,
  detectStartCommands,
  loadProject,
  type StartCandidate,
} from '@shakedown-dev/core';
import { RunSetupError, runScripts, summarize } from '@shakedown-dev/runner';
import { AppConfig, PRODUCT } from '@shakedown-dev/spec';
import { isMap, parseDocument } from 'yaml';
import type { Io } from '../io.js';

/** Which coding agent this repo (or terminal) seems to use, for the setup line. */
export function detectAgents(
  repoRoot: string,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const found: string[] = [];
  const has = (p: string) => existsSync(join(repoRoot, p));
  if (env.CLAUDECODE || has('.claude') || has('CLAUDE.md')) found.push('claude-code');
  if (has('.cursor') || env.CURSOR_TRACE_ID) found.push('cursor');
  if (has('.codex') || has('AGENTS.md')) found.push('codex');
  if (has('.agent') || has('.antigravity') || env.ANTIGRAVITY_AGENT) found.push('antigravity');
  return found;
}

const SERVER = PRODUCT.mcpServerName;
const NPX = `npx -y ${PRODUCT.cliPackage} mcp`;

export const SETUP_LINES: Record<string, string> = {
  'claude-code': `claude mcp add ${SERVER} -- ${NPX}`,
  codex: `codex mcp add ${SERVER} -- ${NPX}`,
  cursor: `add to .cursor/mcp.json: { "mcpServers": { "${SERVER}": { "command": "npx", "args": ["-y", "${PRODUCT.cliPackage}", "mcp"] } } }`,
  antigravity: `in the MCP servers panel, add "${SERVER}" with command: ${NPX}`,
};

export function explainOptions(repoRoot: string, missing: string, io: Io): void {
  const agents = detectAgents(repoRoot);
  io.out(`${missing}`);
  io.out('');
  io.out('Two ways to create them (one time; runs after that use no AI):');
  io.out('');
  io.out('  1. Ask your coding agent (free on the plan you already have).');
  const shown = agents.length ? agents : Object.keys(SETUP_LINES);
  for (const a of shown) io.out(`     ${a}: ${SETUP_LINES[a]}`);
  io.out('     Then ask it: "Shake down this app."');
  io.out('');
  io.out('  2. Built-in mode with your own Anthropic API key (headless, billed to that key).');
  io.out(`     Set ANTHROPIC_API_KEY, then run: ${PRODUCT.bin} build`);
  io.out('     (API keys only; subscription or OAuth logins are never used.)');
  io.out('');
  io.out('More: docs/agents.md');
}

async function ask(question: string, choices: string[], io: Io): Promise<number | undefined> {
  if (!process.stdin.isTTY) return undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    io.out(question);
    for (const [i, c] of choices.entries()) io.out(`  ${i + 1}. ${c}`);
    const answer = (await rl.question('Number (or Enter to cancel): ')).trim();
    const n = Number(answer);
    return Number.isInteger(n) && n >= 1 && n <= choices.length ? n - 1 : undefined;
  } finally {
    rl.close();
  }
}

/** Saves app.start in shakedown.yaml, keeping comments and layout. */
async function saveStart(specDir: string, c: StartCandidate): Promise<void> {
  const file = join(specDir, PRODUCT.configFile);
  const doc = parseDocument(await readFile(file, 'utf8'));
  if (!isMap(doc.get('app'))) doc.set('app', doc.createNode({}));
  doc.setIn(['app', 'start'], c.command);
  doc.setIn(['app', 'cwd'], c.cwd);
  await writeFile(file, doc.toString({ lineWidth: 0 }));
}

export interface HomeOptions {
  dir: string;
  mode?: 'draft' | 'ci' | 'signoff';
  /** For tests: never prompt. */
  interactive?: boolean;
}

/**
 * `shakedown` with no command, in a repo: run what exists with zero AI, starting the app if
 * needed (asking once how, and saving the answer); otherwise explain how to create the files.
 */
export async function home(options: HomeOptions, io: Io): Promise<number> {
  const repoRoot = io.cwd;
  const specDir = join(repoRoot, options.dir);
  if (!existsSync(join(specDir, PRODUCT.configFile))) {
    explainOptions(
      repoRoot,
      `No ${PRODUCT.name} project here yet (${options.dir}/${PRODUCT.configFile}).`,
      io,
    );
    return 0;
  }
  const project = await loadProject(specDir);
  if (project.issues.length || !project.config) {
    io.err(`Some ${PRODUCT.name} files are invalid; run \`${PRODUCT.bin} validate\` to see them.`);
    return 2;
  }
  if (project.scripts.size === 0) {
    explainOptions(
      repoRoot,
      project.days.size ? 'Days exist but no Scripts are compiled yet.' : 'No Days or Scripts yet.',
      io,
    );
    return 0;
  }
  const config = project.config;
  const app = new AppProcess();
  let started: AppStatus | undefined;
  if (!(await AppProcess.answers(config.baseUrl))) {
    let start = config.app;
    if (!start) {
      const found = await detectStartCommands(repoRoot);
      let pick: StartCandidate | undefined;
      const [first, second] = found;
      if (first && (!second || first.score > second.score + 10)) pick = first;
      else if (found.length && options.interactive !== false) {
        const i = await ask(
          `Nothing answers at ${config.baseUrl}. How does this app start?`,
          found.map((c) => `${c.command}  (${c.source})`),
          io,
        );
        if (i !== undefined) pick = found[i];
      }
      if (!pick) {
        io.err(
          `Nothing answers at ${config.baseUrl}, and ${PRODUCT.name} doesn't know how to start the app.`,
        );
        if (found.length) io.err(`Detected: ${found.map((c) => c.command).join(', ')}.`);
        io.err(
          `Start it yourself, or add app.start to ${PRODUCT.configFile}, and run ${PRODUCT.bin} again.`,
        );
        return 2;
      }
      await saveStart(specDir, pick);
      io.out(
        `Saved app.start: "${pick.command}" in ${relative(repoRoot, join(specDir, PRODUCT.configFile))}.`,
      );
      start = AppConfig.parse({ start: pick.command, cwd: pick.cwd });
    }
    io.out(`Starting the app: ${start.start}`);
    try {
      started = await app.start(repoRoot, start, config.baseUrl);
    } catch (e) {
      io.err((e as Error).message);
      for (const l of app.status().output.slice(-10)) io.err(`  ${l}`);
      return 2;
    }
  }
  const t0 = performance.now();
  try {
    const { result, runDir } = await runScripts({
      projectDir: specDir,
      outDir: join(repoRoot, PRODUCT.stateDir, 'runs'),
      verificationCacheFile: join(repoRoot, PRODUCT.stateDir, 'verification.json'),
      baselines: { dir: join(repoRoot, PRODUCT.stateDir, 'baselines'), write: 'missing' },
      ...(options.mode ? { mode: options.mode } : {}),
    });
    summarize(result, runDir, io);
    io.out(`  ${Math.round((performance.now() - t0) / 100) / 10}s, no AI used.`);
    io.out(`  See the report: ${PRODUCT.bin} studio`);
    return result.status === 'passed' ? 0 : 1;
  } catch (e) {
    if (e instanceof RunSetupError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  } finally {
    if (started) await app.stop();
  }
}
