/** Tools the MCP server will expose to coding agents. */
export const PLANNED_TOOLS = [
  'shakedown.discover.start',
  'shakedown.discover.submit',
  'shakedown.plan',
  'shakedown.validate',
  'shakedown.run',
  'shakedown.report',
  'shakedown.findings',
] as const;
export type ToolName = (typeof PLANNED_TOOLS)[number];

export interface McpServerOptions {
  /** Path to the project's Shakedown folder. */
  projectDir: string;
}

/** TODO(phase-4): stdio MCP server. Approval of Days stays with humans, not agents. */
export async function startServer(_options: McpServerOptions): Promise<never> {
  throw new Error('@shakedown-dev/mcp is not implemented yet (planned for Phase 4).');
}
