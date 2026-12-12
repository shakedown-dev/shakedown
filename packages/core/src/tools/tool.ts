import { PRODUCT } from '@shakedown-dev/spec';
import type { z } from 'zod';

/**
 * The contract every deterministic tool follows, whoever calls it: the MCP server (the user's
 * coding agent does the reasoning) or the built-in loop (bring-your-own-key). Tools never call
 * a model. Their output is compact, redacted, and measured.
 */

/** Which AI step a tool serves; used to split the size ledger. */
export type ToolPhase = 'setup' | 'discovery' | 'plan' | 'compile' | 'run' | 'heal' | 'report';

export interface ToolImage {
  /** Base64. */
  data: string;
  mimeType: 'image/jpeg' | 'image/png';
}

export interface ToolResult {
  text: string;
  images?: ToolImage[];
  /** True when the call failed; `text` explains what to do instead. */
  isError?: boolean;
}

/** Shared state for one agent session (one MCP connection, or one built-in loop run). */
export interface ToolContext {
  /** The app's repository root. */
  repoRoot: string;
  /** The Shakedown folder with spec files (default `<repoRoot>/shakedown`). */
  specDir: string;
  /** Working state: runs, caches, ledgers (default `<repoRoot>/.shakedown`). */
  stateDir: string;
  /** Session-scoped singletons, created on first use (browser, app process, ...). */
  service<T>(key: string, create: () => T): T;
  /** Registers cleanup for the end of the session. */
  onClose(fn: () => Promise<void> | void): void;
}

export interface ToolDefinition<I = unknown> {
  /** snake_case, stable: agents and briefs refer to it. */
  name: string;
  title: string;
  /** One or two sentences: when to use it and what it returns. */
  description: string;
  phase: ToolPhase;
  input: z.ZodType<I>;
  /** True when the tool only reads (no files written, no app or browser state changed). */
  readOnly?: boolean;
  run(input: I, ctx: ToolContext): Promise<ToolResult>;
}

/** Helper that keeps the input type when listing tools of different shapes. */
export function defineTool<I>(tool: ToolDefinition<I>): ToolDefinition<I> {
  return tool;
}

export const ok = (text: string, images?: ToolImage[]): ToolResult =>
  images?.length ? { text, images } : { text };
export const fail = (text: string): ToolResult => ({ text, isError: true });

/** A simple ToolContext for tests and the built-in loop. */
export function createToolContext(options: {
  repoRoot: string;
  specDir?: string;
  stateDir?: string;
}): ToolContext & { close(): Promise<void> } {
  const services = new Map<string, unknown>();
  const closers: Array<() => Promise<void> | void> = [];
  return {
    repoRoot: options.repoRoot,
    specDir: options.specDir ?? `${options.repoRoot}/${PRODUCT.specDir}`,
    stateDir: options.stateDir ?? `${options.repoRoot}/${PRODUCT.stateDir}`,
    service<T>(key: string, create: () => T): T {
      if (!services.has(key)) services.set(key, create());
      return services.get(key) as T;
    },
    onClose(fn) {
      closers.push(fn);
    },
    async close() {
      for (const fn of closers.reverse()) await fn();
      closers.length = 0;
      services.clear();
    },
  };
}
