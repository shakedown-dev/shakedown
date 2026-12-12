/**
 * Provider-agnostic model layer for **built-in mode**: Shakedown's own loop runs the same briefs
 * and tools the user's coding agent uses over MCP, for headless use (CI healing, schedules, the
 * PR bot, the cloud). In agent-hosted mode (the default) nothing here is used.
 *
 * Providers:
 * - `anthropic`: the Claude API with an API key from the environment. API keys only:
 *   subscription or OAuth tokens are never supported.
 * - `fake`: replays recorded responses, for tests (CI never needs a key).
 * - Later (Phase 3): `agent`, where the user's own coding agent supplies completions through
 *   MCP. The types below carry nothing provider-specific so that adapter fits without changes.
 *
 * The deterministic packages (spec, core, drivers, runner, invariants, report, export) never
 * import this package.
 */

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResultBlock {
  type: 'tool_result';
  toolUseId: string;
  content: string;
  /** Base64 images returned by the tool. */
  images?: Array<{ data: string; mimeType: 'image/jpeg' | 'image/png' }>;
  isError?: boolean;
}

/**
 * A block only its provider understands (e.g. a thinking block), passed back unchanged on the
 * next request. Never inspected, never edited.
 */
export interface OpaqueBlock {
  type: 'opaque';
  provider: string;
  data: unknown;
}

export type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock | OpaqueBlock;

export interface ModelMessage {
  role: 'user' | 'assistant';
  content: ContentBlock[];
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  /** Provider model id. */
  model: string;
  /** Version of the brief/prompt that produced this request, e.g. "discover@1.1.0". */
  promptVersion: string;
  system: string;
  messages: ModelMessage[];
  tools: ToolSpec[];
  maxTokens: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface ModelResponse {
  content: ContentBlock[];
  stopReason: StopReason;
  /** The model that actually answered (it can differ after a server-side fallback). */
  model: string;
  /** Real counts reported by the provider; zero for the fake provider. */
  usage: Usage;
}

export interface ModelProvider {
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** One line in the ledger of every model call. */
export interface ModelLedgerEntry {
  at: string;
  provider: string;
  model: string;
  promptVersion: string;
  /** sha256 of system + tools: the prompt template. */
  promptHash: string;
  /** sha256 of the messages: the input. */
  inputHash: string;
  /** The task the loop was on (discover, plan, compile, ...). */
  task: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  /** Served from Shakedown's response cache: no tokens spent. */
  cached: boolean;
}
