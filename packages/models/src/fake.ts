import type { ContentBlock, ModelProvider, ModelRequest, ModelResponse } from './types.js';

/**
 * Replays recorded responses in order: what a model answered to the exact requests of a
 * session. Used by every test, so CI never needs an API key. Throws when the script runs out,
 * so a test can never silently pass on an unexpected extra call.
 */
export class FakeProvider implements ModelProvider {
  readonly id = 'fake';
  #i = 0;
  readonly requests: ModelRequest[] = [];

  constructor(
    private readonly responses: Array<{
      content: ContentBlock[];
      stopReason?: ModelResponse['stopReason'];
    }>,
  ) {}

  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request);
    const next = this.responses[this.#i++];
    if (!next) throw new Error(`FakeProvider: no recorded response for call ${this.#i}.`);
    return {
      content: next.content,
      stopReason:
        next.stopReason ??
        (next.content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
      model: request.model,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
  }

  get remaining(): number {
    return this.responses.length - this.#i;
  }
}

/**
 * Turns a recorded agent session (tool calls in order) into fake model responses: one tool
 * call per turn, then a closing message. The same recordings drive the MCP eval.
 */
export function responsesFromToolCalls(
  calls: Array<{ tool: string; args?: Record<string, unknown> }>,
  closing = 'Done: the app is discovered, planned, compiled and run.',
): Array<{ content: ContentBlock[] }> {
  return [
    ...calls.map((c, i) => ({
      content: [
        { type: 'tool_use' as const, id: `toolu_rec_${i + 1}`, name: c.tool, input: c.args ?? {} },
      ],
    })),
    { content: [{ type: 'text' as const, text: closing }] },
  ];
}
