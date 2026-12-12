import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CORE_VERSION,
  collectSecrets,
  createToolContext,
  redact,
  redactSecretPatterns,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import { appendLedger, imageTokens, measure } from './ledger.js';
import { loadConfig } from './project.js';
import { allTools } from './registry.js';
import { currentTask } from './tools/project.js';

export const INSTRUCTIONS = `${PRODUCT.name} runs realistic days of real users on this app and reports what broke.
You do the reasoning; ${PRODUCT.name} gives you task briefs and deterministic tools, validates what you submit and saves it.
Start with next_task, follow its brief, and call next_task again after each submit.
Never mark anything approved: approving Days and Scripts is for humans. Runs use draft mode.
Prefer compact tools: screen_act returns a diff; use screen_query before screen_look; images are a last resort.`;

export interface McpServerOptions {
  repoRoot: string;
  specDir?: string;
  stateDir?: string;
}

async function knownSecrets(ctx: ToolContext): Promise<Set<string>> {
  try {
    return collectSecrets((await loadConfig(ctx)).data);
  } catch {
    return new Set();
  }
}

/**
 * Runs one tool: catches errors, redacts the output (known secrets and secret-looking values),
 * appends a size footer and records the size in the ledger.
 */
export async function callTool(
  tool: ToolDefinition<never>,
  args: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  let result: ToolResult;
  const parsed = tool.input.safeParse(args ?? {});
  if (!parsed.success) {
    result = {
      text: `Invalid input:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')}`,
      isError: true,
    };
  } else {
    try {
      result = await tool.run(parsed.data, ctx);
    } catch (e) {
      result = { text: (e as Error).message, isError: true };
    }
  }
  const text = redactSecretPatterns(redact(result.text, await knownSecrets(ctx)));
  const size = measure(text);
  const images = result.images ?? [];
  // Image size from the JPEG/PNG header is overkill here; tools return width x height in text.
  const dims = /(\d+)x(\d+)/.exec(text);
  const imgTokens =
    images.length && dims ? imageTokens(Number(dims[1]), Number(dims[2])) * images.length : 0;
  await appendLedger(ctx.stateDir, {
    at: new Date().toISOString(),
    tool: tool.name,
    task: currentTask(ctx).id,
    chars: size.chars,
    tokens: size.tokens,
    images: images.length,
    imageTokens: imgTokens,
    isError: Boolean(result.isError),
  });
  const footer = `\n[${PRODUCT.slug}: ${size.chars} chars ≈ ${size.tokens} tokens${images.length ? ` + ${images.length} image(s) ≈ ${imgTokens} tokens` : ''}]`;
  return { ...result, text: text + footer };
}

export function createMcpServer(options: McpServerOptions) {
  const ctx = createToolContext({
    repoRoot: options.repoRoot,
    specDir: options.specDir ?? join(options.repoRoot, PRODUCT.specDir),
    stateDir: options.stateDir ?? join(options.repoRoot, PRODUCT.stateDir),
  });
  const server = new McpServer(
    { name: PRODUCT.mcpServerName, version: CORE_VERSION },
    { instructions: INSTRUCTIONS },
  );
  for (const tool of allTools()) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: Boolean(tool.readOnly), openWorldHint: false },
      },
      async (args: unknown) => {
        const r = await callTool(tool, args, ctx);
        return {
          content: [
            { type: 'text' as const, text: r.text },
            ...(r.images ?? []).map((i) => ({
              type: 'image' as const,
              data: i.data,
              mimeType: i.mimeType,
            })),
          ],
          ...(r.isError ? { isError: true } : {}),
        };
      },
    );
  }
  return {
    server,
    ctx,
    async close() {
      await ctx.close();
      await server.close();
    },
  };
}

/** `shakedown mcp`: serve over stdio until the client disconnects. */
export async function startStdioServer(options: McpServerOptions): Promise<void> {
  const { server, close } = createMcpServer(options);
  const transport = new StdioServerTransport();
  transport.onclose = () => {
    void close();
  };
  process.on('SIGINT', () => void close().then(() => process.exit(0)));
  await server.connect(transport);
}
