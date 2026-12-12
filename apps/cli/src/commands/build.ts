import { join } from 'node:path';
import { runBuiltIn } from '@shakedown-dev/mcp';
import {
  AnthropicProvider,
  DEFAULT_MODEL,
  MissingApiKeyError,
  readModelLedger,
  summarizeModelLedger,
} from '@shakedown-dev/models';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

export interface BuildOptions {
  model?: string;
  maxTurns?: number;
}

/**
 * `shakedown build`: built-in mode. Shakedown's own loop runs the discover, plan and compile
 * briefs with the user's Anthropic API key, then runs the Scripts. Headless; billed to the key.
 */
export async function build(options: BuildOptions, io: Io): Promise<number> {
  let provider: AnthropicProvider;
  try {
    provider = new AnthropicProvider();
  } catch (e) {
    if (e instanceof MissingApiKeyError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
  const model = options.model ?? DEFAULT_MODEL;
  io.out(
    `Built-in mode with ${model}. Every model call is recorded in ${PRODUCT.stateDir}/model-ledger.jsonl.`,
  );
  const t0 = performance.now();
  const result = await runBuiltIn({
    repoRoot: io.cwd,
    provider,
    model,
    ...(options.maxTurns ? { maxTurns: options.maxTurns } : {}),
    onTurn: (turn, task, tools) =>
      io.out(`  ${String(turn).padStart(3)} ${task.padEnd(9)} ${tools.join(', ') || '(done)'}`),
  });
  const byTask = summarizeModelLedger(await readModelLedger(join(io.cwd, PRODUCT.stateDir)));
  io.out('');
  io.out(
    `Stopped: ${result.stopped} after ${result.turns} turns, ${Math.round((performance.now() - t0) / 1000)}s.`,
  );
  if (result.summary) io.out(result.summary);
  let cost = 0;
  for (const [task, t] of Object.entries(byTask)) {
    cost += t.costUsd;
    io.out(
      `  ${task.padEnd(9)} ${t.calls} calls (${t.cached} cached)  in ${t.inputTokens}  out ${t.outputTokens}  $${t.costUsd.toFixed(4)}`,
    );
  }
  io.out(`  total ≈ $${cost.toFixed(4)}`);
  return result.stopped === 'done' ? 0 : 1;
}

/**
 * `shakedown triage`: built-in mode for one task. Explains the latest Run's Findings with the
 * triage brief and the user's API key; writes advisory notes (triage.json), never a result.
 */
export async function triageCommand(
  options: BuildOptions & { task?: 'triage' | 'heal' },
  io: Io,
): Promise<number> {
  const task = options.task ?? 'triage';
  let provider: AnthropicProvider;
  try {
    provider = new AnthropicProvider();
  } catch (e) {
    if (e instanceof MissingApiKeyError) {
      io.err(e.message);
      io.err(
        'Without a key, ask your coding agent instead: it reads the triage brief over MCP (get_brief { id: triage }).',
      );
      return 2;
    }
    throw e;
  }
  const model = options.model ?? DEFAULT_MODEL;
  io.out(
    task === 'triage'
      ? `Triage with ${model} (advisory notes only; the Run's result does not change).`
      : `Healing with ${model}: target-only Script patches, saved as drafts that need a human approval.`,
  );
  const result = await runBuiltIn({
    repoRoot: io.cwd,
    provider,
    model,
    task,
    maxTurns: options.maxTurns ?? 30,
    onTurn: (turn, _task, tools) =>
      io.out(`  ${String(turn).padStart(3)} ${tools.join(', ') || '(done)'}`),
  });
  if (result.summary) io.out(result.summary);
  return result.stopped === 'done' ? 0 : 1;
}
