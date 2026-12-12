import { COMPILER_TOOLS } from '@shakedown-dev/compiler';
import type { ToolDefinition } from '@shakedown-dev/core';
import { DISCOVERY_TOOLS } from '@shakedown-dev/discovery';
import { HEALER_TOOLS } from '@shakedown-dev/healer';
import { PLANNER_TOOLS } from '@shakedown-dev/planner';
import { RECORDER_TOOLS } from '@shakedown-dev/recorder';
import { TRIAGE_TOOLS } from '@shakedown-dev/triage';
import { PROJECT_TOOLS } from './tools/project.js';
import { REVIEW_TOOLS } from './tools/review.js';
import { SCREEN_TOOLS } from './tools/screen.js';

/**
 * Every tool, transport-agnostic. The MCP server exposes them to the user's coding agent; the
 * built-in loop (bring-your-own-key) will call the same list.
 */
export function allTools(): ToolDefinition<never>[] {
  return [
    ...PROJECT_TOOLS,
    ...DISCOVERY_TOOLS,
    ...PLANNER_TOOLS,
    ...RECORDER_TOOLS,
    ...SCREEN_TOOLS,
    ...COMPILER_TOOLS,
    ...HEALER_TOOLS,
    ...TRIAGE_TOOLS,
    ...REVIEW_TOOLS,
  ] as unknown as ToolDefinition<never>[];
}
