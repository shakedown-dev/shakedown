import { z } from 'zod';
import { Id } from './common.js';

/**
 * A task brief: what an AI step must produce and how, for whoever does the reasoning (the
 * user's coding agent over MCP, or Shakedown's built-in loop). Briefs are versioned; the
 * version is recorded with everything produced from them, so outputs stay reproducible.
 */
export const Brief = z.strictObject({
  id: Id,
  /** Bump on any change to the text, the tools or the output contract. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/, 'must be MAJOR.MINOR.PATCH'),
  title: z.string().min(1),
  goal: z.string().min(1),
  /** Inputs the brief is rendered with, e.g. the Day to compile. */
  inputs: z
    .array(z.strictObject({ name: z.string().min(1), description: z.string().min(1) }))
    .default([]),
  /** Ordered steps, each naming the tools to use. */
  steps: z.array(z.string().min(1)).min(1),
  /** Hard rules: what must never be done. */
  rules: z.array(z.string().min(1)).default([]),
  /** Tools the brief expects to be used; every name must exist in the tool registry. */
  tools: z.array(z.string().min(1)).min(1),
  output: z.strictObject({
    kind: z.enum(['ProductMap', 'Day', 'Script', 'Project', 'TriageNotes']),
    /** The tool that validates and saves the result. */
    submitWith: z.string().min(1),
    /** A small, valid example in YAML. Domain-neutral. */
    example: z.string().min(1),
  }),
});
export type Brief = z.infer<typeof Brief>;

/**
 * Renders a brief as compact Markdown for the reasoning side. Inputs are passed as plain
 * strings (already compact and redacted by the caller).
 */
export function renderBrief(brief: Brief, inputs: Record<string, string> = {}): string {
  const lines = [
    `# ${brief.title} (brief ${brief.id}@${brief.version})`,
    '',
    brief.goal,
    '',
    '## Steps',
    ...brief.steps.map((s, i) => `${i + 1}. ${s}`),
  ];
  if (brief.rules.length) lines.push('', '## Rules', ...brief.rules.map((r) => `- ${r}`));
  const given = brief.inputs.filter((i) => inputs[i.name] !== undefined);
  if (given.length) {
    lines.push('', '## Inputs');
    for (const i of given) lines.push(`### ${i.name}`, inputs[i.name] as string);
  }
  lines.push(
    '',
    `## Output: a ${brief.output.kind}, submitted with \`${brief.output.submitWith}\``,
    'It is validated against the schema; fix any reported problems and submit again.',
    '```yaml',
    brief.output.example.trim(),
    '```',
  );
  return lines.join('\n');
}
