import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { costUsd } from './pricing.js';
import type { ModelLedgerEntry, ModelProvider, ModelRequest, ModelResponse } from './types.js';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Stable JSON: sorted object keys, so equal requests hash equally. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

export function requestHashes(r: ModelRequest): {
  promptHash: string;
  inputHash: string;
  key: string;
} {
  const promptHash = sha256(stableJson({ system: r.system, tools: r.tools }));
  const inputHash = sha256(stableJson(r.messages));
  const key = sha256(`${r.model}\n${r.promptVersion}\n${promptHash}\n${inputHash}`);
  return { promptHash, inputHash, key };
}

export interface ResponseCache {
  get(key: string): Promise<ModelResponse | undefined>;
  set(key: string, response: ModelResponse): Promise<void>;
}

/** Responses on disk, one JSON file per key, so reruns of the same AI step are free and identical. */
export class FileResponseCache implements ResponseCache {
  constructor(private readonly dir: string) {}

  async get(key: string): Promise<ModelResponse | undefined> {
    try {
      return JSON.parse(await readFile(join(this.dir, `${key}.json`), 'utf8')) as ModelResponse;
    } catch {
      return undefined;
    }
  }

  async set(key: string, response: ModelResponse): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${key}.json`), JSON.stringify(response));
  }
}

export const MODEL_LEDGER_FILE = 'model-ledger.jsonl';

export async function readModelLedger(stateDir: string): Promise<ModelLedgerEntry[]> {
  const text = await readFile(join(stateDir, MODEL_LEDGER_FILE), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ModelLedgerEntry);
}

/** Totals per task: real tokens and estimated cost. */
export function summarizeModelLedger(entries: ModelLedgerEntry[]) {
  const out: Record<
    string,
    { calls: number; cached: number; inputTokens: number; outputTokens: number; costUsd: number }
  > = {};
  for (const e of entries) {
    out[e.task] ??= { calls: 0, cached: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const t = out[e.task] as (typeof out)[string];
    t.calls++;
    if (e.cached) t.cached++;
    t.inputTokens += e.inputTokens + e.cacheReadTokens + e.cacheWriteTokens;
    t.outputTokens += e.outputTokens;
    t.costUsd = Math.round((t.costUsd + e.costUsd) * 1_000_000) / 1_000_000;
  }
  return out;
}

/**
 * Wraps a provider with the response cache and the ledger. Every call is recorded with model,
 * prompt version, hashes, real token counts and cost; cache hits are recorded as cached with
 * zero tokens.
 */
export class RecordingProvider implements ModelProvider {
  readonly id: string;
  task = 'setup';

  constructor(
    private readonly inner: ModelProvider,
    private readonly options: { stateDir: string; cache?: ResponseCache },
  ) {
    this.id = inner.id;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const { promptHash, inputHash, key } = requestHashes(request);
    const hit = await this.options.cache?.get(key);
    const response = hit ?? (await this.inner.complete(request));
    if (!hit) await this.options.cache?.set(key, response);
    const usage = hit
      ? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
      : response.usage;
    const entry: ModelLedgerEntry = {
      at: new Date().toISOString(),
      provider: this.inner.id,
      model: response.model,
      promptVersion: request.promptVersion,
      promptHash,
      inputHash,
      task: this.task,
      ...usage,
      costUsd: costUsd(response.model, usage),
      cached: Boolean(hit),
    };
    await mkdir(this.options.stateDir, { recursive: true });
    await appendFile(join(this.options.stateDir, MODEL_LEDGER_FILE), `${JSON.stringify(entry)}\n`);
    return response;
  }
}
