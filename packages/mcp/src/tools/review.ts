import { appendApprovalRequest, defineTool, fail, loadProject, ok } from '@shakedown-dev/core';
import { Id, PRODUCT } from '@shakedown-dev/spec';
import { z } from 'zod';

/** Where Studio listens by default (`studio` command). */
export const STUDIO_URL = 'http://127.0.0.1:4400';

/**
 * The only review tool an agent gets (D39): it asks. Approving, rejecting and confirming are
 * for humans, in the terminal or in Studio; no MCP tool writes status, approvedBy, approvedHash
 * or confirmedBy.
 */
export const requestApprovalTool = defineTool({
  name: 'request_approval',
  title: 'Ask a human to approve Days and Scripts',
  description:
    'Records that you ask the user to review these Days/Scripts and returns how they can do it (Studio link or terminal command). You cannot approve anything yourself. Default: every Day and Script that is not approved yet.',
  phase: 'report',
  input: z.strictObject({
    ids: z.array(Id).default([]),
    note: z.string().max(500).optional(),
  }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    const items: Array<{ kind: 'Day' | 'Script'; id: string; day?: string }> = [];
    const unknown: string[] = [];
    const pick = (id: string) => {
      const day = project.days.get(id);
      const script = project.scripts.get(id)?.script;
      if (day && day.status !== 'approved') items.push({ kind: 'Day', id });
      if (script && script.status !== 'approved')
        items.push({ kind: 'Script', id, ...(script.day ? { day: script.day } : {}) });
      if (!day && !script) unknown.push(id);
    };
    if (input.ids.length) for (const id of input.ids) pick(id);
    else for (const id of new Set([...project.days.keys(), ...project.scripts.keys()])) pick(id);
    if (unknown.length) return fail(`No Day or Script ${unknown.join(', ')}.`);
    if (!items.length) return ok('Nothing to review: everything named is already approved.');
    await appendApprovalRequest(ctx.stateDir, {
      at: new Date().toISOString(),
      items,
      ...(input.note ? { note: input.note } : {}),
    });
    const ids = [...new Set(items.map((i) => i.id))];
    return ok(
      [
        `Asked for review: ${items.map((i) => `${i.kind} ${i.id}`).join(', ')}.`,
        'Tell the user, and stop there: only a human can approve.',
        `- Studio: ${STUDIO_URL}/ (start it with \`${PRODUCT.bin} studio --open\`; the request is shown at the top)`,
        `- Terminal: ${PRODUCT.bin} approve ${ids.join(' ')}`,
        'Until then they run in draft mode only; ci refuses them.',
      ].join('\n'),
    );
  },
});

export const REVIEW_TOOLS = [requestApprovalTool];
