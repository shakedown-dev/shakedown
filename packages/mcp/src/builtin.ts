import { join } from 'node:path';
import { createToolContext } from '@shakedown-dev/core';
import {
  type ContentBlock,
  DEFAULT_MODEL,
  FileResponseCache,
  type ModelMessage,
  type ModelProvider,
  RecordingProvider,
  type ToolResultBlock,
  type ToolSpec,
} from '@shakedown-dev/models';
import { PRODUCT } from '@shakedown-dev/spec';
import { z } from 'zod';
import { BRIEFS, type TaskId } from './briefs.js';
import { allTools } from './registry.js';
import { callTool, INSTRUCTIONS } from './server.js';
import { currentTask } from './tools/project.js';

/**
 * Built-in mode: Shakedown's own loop runs the same briefs and tools the user's coding agent
 * uses over MCP, with a model provider (an API key, or a fake in tests). For headless use only;
 * agent-hosted mode is the default. Every model call goes through the response cache and the
 * model ledger; every tool result through the same redaction and size ledger as MCP.
 */

export const BUILTIN_VERSION = '1.0.0';

const SYSTEM = `${INSTRUCTIONS}
You are running headless in ${PRODUCT.name}'s built-in mode: no human is watching.
Work through next_task until it says to run, then call run_scripts and report, and finish with a two-line summary.
Batch several actions per screen_act call. Keep every submission small and valid.`;

export interface BuiltInOptions {
  repoRoot: string;
  provider: ModelProvider;
  model?: string;
  specDir?: string;
  stateDir?: string;
  /** Safety cap on model turns. */
  maxTurns?: number;
  maxTokens?: number;
  /** Reuse identical responses from .shakedown/model-cache. Default true. */
  cache?: boolean;
  onTurn?: (turn: number, task: string, tools: string[]) => void;
  /**
   * One task instead of the whole first run: `triage` explains the latest Run's Findings with
   * the triage brief (advisory notes only, D55).
   */
  task?: 'triage' | 'heal';
}

export interface BuiltInResult {
  turns: number;
  stopped: 'done' | 'max_turns' | 'refusal' | 'max_tokens';
  summary: string;
}

export function toolSpecs(): ToolSpec[] {
  return allTools().map((t) => {
    const { $schema: _s, ...schema } = z.toJSONSchema(t.input as z.ZodType, {
      io: 'input',
    }) as Record<string, unknown>;
    return { name: t.name, description: t.description, inputSchema: schema };
  });
}

export async function runBuiltIn(options: BuiltInOptions): Promise<BuiltInResult> {
  const stateDir = options.stateDir ?? join(options.repoRoot, PRODUCT.stateDir);
  const ctx = createToolContext({
    repoRoot: options.repoRoot,
    specDir: options.specDir ?? join(options.repoRoot, PRODUCT.specDir),
    stateDir,
  });
  const recorder = new RecordingProvider(options.provider, {
    stateDir,
    ...(options.cache === false
      ? {}
      : { cache: new FileResponseCache(join(stateDir, 'model-cache')) }),
  });
  // Tools that record who wrote something (e.g. triage notes) see built-in mode.
  ctx.service('host', () => 'built-in');
  if (options.task) currentTask(ctx).id = options.task;
  const tools = allTools();
  const specs = toolSpecs();
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text:
            options.task === 'triage'
              ? 'Triage the latest Run: call get_brief with id triage and follow it, then finish with a two-line summary.'
              : options.task === 'heal'
                ? 'The latest Run says the UI changed (kind "drift"). For each drifted Script, follow the heal brief: heal_script, then submit_script_patch. Never change anything but targets. Finish with a two-line summary.'
                : 'Shake down this app: call next_task and follow its briefs until every Day has a Script, then run them and report.',
        },
      ],
    },
  ];
  const maxTurns = options.maxTurns ?? 150;
  let summary = '';
  try {
    for (let turn = 1; turn <= maxTurns; turn++) {
      const task = currentTask(ctx).id;
      recorder.task = task;
      const brief = BRIEFS[task as TaskId];
      const response = await recorder.complete({
        model: options.model ?? DEFAULT_MODEL,
        promptVersion: `builtin@${BUILTIN_VERSION}/${task}@${brief?.version ?? '-'}`,
        system: SYSTEM,
        messages,
        tools: specs,
        maxTokens: options.maxTokens ?? 16_000,
      });
      // The whole content goes back, opaque blocks (e.g. thinking) included, unchanged.
      messages.push({ role: 'assistant', content: response.content });
      if (response.stopReason === 'refusal') return { turns: turn, stopped: 'refusal', summary };
      if (response.stopReason === 'max_tokens')
        return { turns: turn, stopped: 'max_tokens', summary };
      const calls = response.content.filter((b) => b.type === 'tool_use');
      options.onTurn?.(
        turn,
        task,
        calls.map((c) => c.name),
      );
      if (calls.length === 0) {
        summary = response.content
          .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
        return { turns: turn, stopped: 'done', summary };
      }
      // All results of one turn go back in a single user message.
      const results: ToolResultBlock[] = [];
      for (const call of calls) {
        const tool = tools.find((t) => t.name === call.name);
        if (!tool) {
          results.push({
            type: 'tool_result',
            toolUseId: call.id,
            content: `Unknown tool "${call.name}".`,
            isError: true,
          });
          continue;
        }
        const r = await callTool(tool, call.input, ctx);
        results.push({
          type: 'tool_result',
          toolUseId: call.id,
          content: r.text,
          ...(r.images?.length ? { images: r.images } : {}),
          ...(r.isError ? { isError: true } : {}),
        });
      }
      messages.push({ role: 'user', content: results });
    }
    return { turns: maxTurns, stopped: 'max_turns', summary };
  } finally {
    await ctx.close();
  }
}
