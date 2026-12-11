import { describe, expect, it } from 'vitest';
import { createProvider, type ModelProvider } from '../src/index.js';

describe('models (stub)', () => {
  it('exposes a provider interface that a fake can implement', async () => {
    const fake: ModelProvider = {
      id: 'fake',
      complete: async (req) => ({
        text: 'ok',
        model: req.model,
        inputTokens: 1,
        outputTokens: 1,
        cached: false,
      }),
    };
    const res = await fake.complete({
      model: 'm',
      promptVersion: 'v1',
      messages: [],
      maxTokens: 10,
    });
    expect(res.text).toBe('ok');
  });

  it('does not implement a provider yet', () => {
    expect(() =>
      createProvider({ provider: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', model: 'm' }),
    ).toThrow(/not implemented/);
  });
});
