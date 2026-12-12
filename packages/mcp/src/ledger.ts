import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { estimateTokens } from '@shakedown-dev/perception';

/**
 * The size ledger: every tool result Shakedown returns to the agent, measured. In agent-hosted
 * mode this is what Shakedown costs the user's subscription, so it is measured, never guessed.
 * Text tokens are estimated as characters / 4; image tokens as width * height / 750.
 */
export interface LedgerEntry {
  at: string;
  tool: string;
  /** The task the agent was working on (from next_task / get_brief), else the tool's phase. */
  task: string;
  chars: number;
  tokens: number;
  images: number;
  imageTokens: number;
  isError: boolean;
}

export const LEDGER_FILE = 'agent-ledger.jsonl';

export function imageTokens(width: number, height: number): number {
  return Math.ceil((width * height) / 750);
}

export function measure(text: string): { chars: number; tokens: number } {
  return { chars: text.length, tokens: estimateTokens(text) };
}

export async function appendLedger(stateDir: string, entry: LedgerEntry): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  await appendFile(join(stateDir, LEDGER_FILE), `${JSON.stringify(entry)}\n`);
}

export async function readLedger(stateDir: string): Promise<LedgerEntry[]> {
  const text = await readFile(join(stateDir, LEDGER_FILE), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LedgerEntry);
}

/** Totals per task, for the first-run budget report. */
export function summarizeLedger(
  entries: LedgerEntry[],
): Record<string, { calls: number; chars: number; tokens: number }> {
  const out: Record<string, { calls: number; chars: number; tokens: number }> = {};
  for (const e of entries) {
    out[e.task] ??= { calls: 0, chars: 0, tokens: 0 };
    const t = out[e.task] as { calls: number; chars: number; tokens: number };
    t.calls++;
    t.chars += e.chars;
    t.tokens += e.tokens + e.imageTokens;
  }
  return out;
}
