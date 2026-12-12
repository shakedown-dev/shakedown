import Anthropic from '@anthropic-ai/sdk';
import { PRODUCT } from '@shakedown-dev/spec';
import { DEFAULT_MODEL } from './pricing.js';
import type {
  ContentBlock,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  StopReason,
} from './types.js';

export interface AnthropicProviderOptions {
  /** Environment variable holding the API key (BYOK). Default ANTHROPIC_API_KEY. */
  apiKeyEnv?: string;
  env?: Record<string, string | undefined>;
  /** For tests: a pre-built client. */
  client?: Anthropic;
}

export class MissingApiKeyError extends Error {
  constructor(envName: string) {
    super(
      `Built-in mode needs an Anthropic API key in ${envName}. ${PRODUCT.name} supports API keys only (never subscription or OAuth tokens). Without a key, use agent-hosted mode instead: ask your coding agent to shake down the app over MCP (see docs/agents.md).`,
    );
    this.name = 'MissingApiKeyError';
  }
}

/**
 * The Claude API with an API key from the environment, and nothing else: the key is passed
 * explicitly, which stops the SDK from falling back to an auth token, a saved login profile or
 * any other OAuth credential. Shakedown never supports subscription or OAuth tokens.
 */
export class AnthropicProvider implements ModelProvider {
  readonly id = 'anthropic';
  readonly #client: Anthropic;

  constructor(options: AnthropicProviderOptions = {}) {
    if (options.client) {
      this.#client = options.client;
      return;
    }
    const name = options.apiKeyEnv ?? 'ANTHROPIC_API_KEY';
    const key = (options.env ?? process.env)[name]?.trim();
    if (!key) throw new MissingApiKeyError(name);
    this.#client = new Anthropic({ apiKey: key });
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const response = await this.#client.beta.messages.create({
      model: request.model || DEFAULT_MODEL,
      max_tokens: request.maxTokens,
      system: request.system,
      // Caches the stable prefix (tools + system + earlier turns) across the loop's turns.
      cache_control: { type: 'ephemeral' },
      tools: request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      })),
      messages: request.messages.map(toParam),
      // If the model declines for a safety reason, the API re-runs the request on a suitable
      // fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    const content: ContentBlock[] = response.content.map((b) => {
      if (b.type === 'text') return { type: 'text', text: b.text };
      if (b.type === 'tool_use')
        return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
      // Thinking, fallback and any future block types: passed back unchanged.
      return { type: 'opaque', provider: 'anthropic', data: b };
    });
    const u = response.usage;
    return {
      content,
      stopReason: mapStop(response.stop_reason),
      model: response.model,
      usage: {
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      },
    };
  }
}

function mapStop(s: string | null): StopReason {
  return s === 'end_turn' || s === 'tool_use' || s === 'max_tokens' || s === 'refusal'
    ? s
    : 'other';
}

function toParam(m: ModelRequest['messages'][number]): Anthropic.Beta.BetaMessageParam {
  return {
    role: m.role,
    content: m.content.map((b): Anthropic.Beta.BetaContentBlockParam => {
      switch (b.type) {
        case 'text':
          return { type: 'text', text: b.text };
        case 'tool_use':
          return {
            type: 'tool_use',
            id: b.id,
            name: b.name,
            input: b.input as Record<string, unknown>,
          };
        case 'tool_result':
          return {
            type: 'tool_result',
            tool_use_id: b.toolUseId,
            is_error: b.isError ?? false,
            content: [
              { type: 'text', text: b.content },
              ...(b.images ?? []).map((i) => ({
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: i.mimeType, data: i.data },
              })),
            ],
          };
        default:
          // opaque: whatever the provider sent, back unchanged
          return b.data as Anthropic.Beta.BetaContentBlockParam;
      }
    }),
  };
}
