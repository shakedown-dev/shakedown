import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  AnthropicProvider,
  costUsd,
  FakeProvider,
  FileResponseCache,
  MissingApiKeyError,
  type ModelRequest,
  RecordingProvider,
  readModelLedger,
  requestHashes,
  responsesFromToolCalls,
  summarizeModelLedger,
} from '../src/index.js';

const request = (text = 'hi'): ModelRequest => ({
  model: 'claude-opus-5-5',
  promptVersion: 'test@1.0.0',
  system: 'sys',
  messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  tools: [{ name: 't', description: 'd', inputSchema: { type: 'object', b: 1, a: 2 } }],
  maxTokens: 100,
});

describe('hashes and cost', () => {
  it('hashes equal requests equally, whatever the key order', () => {
    const a = request();
    const b = {
      ...request(),
      tools: [{ name: 't', description: 'd', inputSchema: { a: 2, type: 'object', b: 1 } }],
    };
    expect(requestHashes(a).key).toBe(requestHashes(b).key);
    expect(requestHashes(a).key).not.toBe(requestHashes(request('other')).key);
    expect(requestHashes(a).promptHash).toBe(requestHashes(request('other')).promptHash);
  });

  it('prices calls from real usage', () => {
    expect(
      costUsd('claude-opus-5-5', {
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ).toBe(6);
    expect(
      costUsd('unknown-model', {
        inputTokens: 5,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ).toBe(0);
  });
});

describe('RecordingProvider', () => {
  it('records every call in the ledger and serves repeats from the cache with zero tokens', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-models-`));
    const inner = {
      id: 'stub',
      calls: 0,
      async complete(r: ModelRequest) {
        this.calls++;
        return {
          content: [{ type: 'text' as const, text: 'ok' }],
          stopReason: 'end_turn' as const,
          model: r.model,
          usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
        };
      },
    };
    const p = new RecordingProvider(inner, {
      stateDir,
      cache: new FileResponseCache(join(stateDir, 'cache')),
    });
    p.task = 'discover';
    await p.complete(request());
    await p.complete(request());
    expect(inner.calls).toBe(1);
    const ledger = await readModelLedger(stateDir);
    expect(ledger.map((e) => [e.cached, e.inputTokens])).toEqual([
      [false, 1000],
      [true, 0],
    ]);
    expect(ledger[0]).toMatchObject({
      promptVersion: 'test@1.0.0',
      task: 'discover',
      costUsd: 0.008,
    });
    expect(summarizeModelLedger(ledger).discover).toMatchObject({
      calls: 2,
      cached: 1,
      inputTokens: 1000,
    });
  });
});

describe('FakeProvider', () => {
  it('replays recorded tool calls, then a closing message, and refuses extra calls', async () => {
    const fake = new FakeProvider(responsesFromToolCalls([{ tool: 'next_task' }]));
    expect((await fake.complete(request())).stopReason).toBe('tool_use');
    expect((await fake.complete(request())).stopReason).toBe('end_turn');
    await expect(fake.complete(request())).rejects.toThrow('no recorded response');
  });
});

describe('AnthropicProvider', () => {
  it('needs an API key and never falls back to auth tokens or OAuth', () => {
    expect(() => new AnthropicProvider({ env: {} })).toThrow(MissingApiKeyError);
    expect(() => new AnthropicProvider({ env: { ANTHROPIC_AUTH_TOKEN: 'oauth-token' } })).toThrow(
      /API keys only/,
    );
    expect(() => new AnthropicProvider({ env: { ANTHROPIC_API_KEY: 'sk-test' } })).not.toThrow();
  });

  it('maps requests and responses, keeping unknown blocks opaque', async () => {
    let sent: Record<string, unknown> | undefined;
    const client = {
      beta: {
        messages: {
          create: async (params: Record<string, unknown>) => {
            sent = params;
            return {
              model: 'claude-opus-5-5',
              stop_reason: 'tool_use',
              content: [
                { type: 'thinking', thinking: '', signature: 'sig' },
                { type: 'tool_use', id: 'tu1', name: 'next_task', input: {} },
              ],
              usage: {
                input_tokens: 10,
                output_tokens: 5,
                cache_read_input_tokens: 3,
                cache_creation_input_tokens: null,
              },
            };
          },
        },
      },
    } as unknown as Anthropic;
    const r = await new AnthropicProvider({ client }).complete({
      ...request(),
      messages: [
        {
          role: 'user',
          content: [{ type: 'tool_result', toolUseId: 'x', content: 'out', isError: true }],
        },
      ],
    });
    expect(r.content[0]).toMatchObject({ type: 'opaque', provider: 'anthropic' });
    expect(r.content[1]).toEqual({ type: 'tool_use', id: 'tu1', name: 'next_task', input: {} });
    expect(r.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 3,
      cacheWriteTokens: 0,
    });
    expect(sent).toMatchObject({
      model: 'claude-opus-5-5',
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
    });
    expect(
      (sent as { messages: Array<{ content: Array<Record<string, unknown>> }> }).messages[0]
        ?.content[0],
    ).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'x',
      is_error: true,
    });
  });
});
