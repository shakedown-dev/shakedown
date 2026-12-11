/**
 * Provider-agnostic LLM layer. Interface only: no provider is implemented yet.
 *
 * Rules for when this is built (Phase 3):
 * - Bring your own key; keys come from the environment, never from spec files.
 * - Every call is recorded in the ledger with model, prompt version and input hash.
 * - Responses are cached by (model, prompt version, input hash) so AI output is reproducible.
 * - Inputs are redacted before they leave the machine.
 * - The deterministic packages (spec, core, runner, invariants, report) never import this.
 */

export type ModelRole = 'user' | 'assistant';

export interface ModelMessage {
  role: ModelRole;
  content: string;
}

export interface ModelRequest {
  /** Provider model id, e.g. an Anthropic model name. */
  model: string;
  /** Version of the prompt template that produced this request. */
  promptVersion: string;
  system?: string;
  messages: ModelMessage[];
  maxTokens: number;
  temperature?: number;
}

export interface ModelResponse {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** True when served from the response cache. */
  cached: boolean;
}

export interface ModelProvider {
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** One line in the ledger of every AI call. */
export interface CallLedgerEntry {
  at: string;
  provider: string;
  model: string;
  promptVersion: string;
  promptHash: string;
  inputHash: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  cached: boolean;
}

export interface ResponseCache {
  get(key: string): Promise<ModelResponse | undefined>;
  set(key: string, response: ModelResponse): Promise<void>;
}

export interface ProviderConfig {
  provider: 'anthropic';
  /** Name of the environment variable holding the key (BYOK). */
  apiKeyEnv: string;
  model: string;
}

/** TODO(phase-3): Anthropic adapter, cache and ledger. */
export function createProvider(_config: ProviderConfig): ModelProvider {
  throw new Error(
    '@shakedown-dev/models: no provider is implemented yet; not implemented until Phase 3.',
  );
}
