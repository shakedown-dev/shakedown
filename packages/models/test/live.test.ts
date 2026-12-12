// Opt-in live test: one tiny real call. Runs only with SHAKEDOWN_LIVE_TEST=1 and an API key;
// CI never needs a key.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { envName, PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { AnthropicProvider, RecordingProvider, readModelLedger } from '../src/index.js';

const live = process.env[envName('LIVE_TEST')] === '1' && Boolean(process.env.ANTHROPIC_API_KEY);

describe.skipIf(!live)('live: Anthropic API', () => {
  it('answers and records real token counts and cost', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-live-`));
    const p = new RecordingProvider(new AnthropicProvider(), { stateDir });
    const r = await p.complete({
      model: 'claude-opus-5-5',
      promptVersion: 'live@1',
      system: 'Reply with exactly: OK',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Ping' }] }],
      tools: [],
      maxTokens: 1000,
    });
    expect(r.content.some((b) => b.type === 'text')).toBe(true);
    const [entry] = await readModelLedger(stateDir);
    expect(entry?.inputTokens).toBeGreaterThan(0);
    expect(entry?.costUsd).toBeGreaterThan(0);
  }, 120_000);
});
