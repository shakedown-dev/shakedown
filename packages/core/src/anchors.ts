import { readFile, writeFile } from 'node:fs/promises';
import { type Citation, reviewHash } from '@shakedown-dev/spec';
import { parseDocument } from 'yaml';
import {
  type CitationContext,
  type CitationState,
  quoteOf,
  repoFile,
  resolveCitation,
} from './citations.js';
import type { LoadedProject } from './project.js';

/** One citation in a spec file, and where it stands (D57). */
export interface CitationEntry {
  file: string;
  /** YAML path to the citation, e.g. ["steps", 0, "expectations", 1, "source"]. */
  path: (string | number)[];
  /** The expectation or invariant it backs. */
  owner: string;
  citation: Citation;
  /**
   * `unanchored`: a `path:line` citation with no quote yet; it still works, but a reformat
   * would break it. `validate --fix-citations` anchors it.
   */
  state: CitationState['state'] | 'unanchored';
  /** For `moved`: the ref the quote is now at. */
  ref?: string;
  problem?: string;
}

const LINE_REF = /^(.*?):(\d+)(?:-(\d+))?$/;
const anchorable = (c: Citation) =>
  (c.kind === 'code' || c.kind === 'docs') && LINE_REF.test(c.ref);

/** Every citation of every Day expectation and Invariant, resolved. */
export async function reviewCitations(
  project: LoadedProject,
  ctx: CitationContext,
): Promise<CitationEntry[]> {
  const sites: Omit<CitationEntry, 'state'>[] = [];
  for (const [id, day] of project.days) {
    const file = project.dayFiles.get(id);
    if (!file) continue;
    for (const [i, step] of day.steps.entries())
      for (const [j, e] of step.expectations.entries())
        if (e.source)
          sites.push({
            file,
            path: ['steps', i, 'expectations', j, 'source'],
            owner: `${id} ${e.id}`,
            citation: e.source,
          });
  }
  for (const [id, inv] of project.invariants) {
    const file = project.invariantFiles.get(id);
    if (file && inv.source)
      sites.push({ file, path: ['source'], owner: `invariant:${id}`, citation: inv.source });
  }
  const out: CitationEntry[] = [];
  for (const s of sites) {
    const r = await resolveCitation(s.citation, ctx);
    if (r.state === 'broken') out.push({ ...s, state: 'broken', problem: r.problem });
    else if (r.state === 'moved') out.push({ ...s, state: 'moved', ref: r.ref });
    else if (!s.citation.quote && anchorable(s.citation)) out.push({ ...s, state: 'unanchored' });
    else out.push({ ...s, state: 'ok' });
  }
  return out;
}

/**
 * `validate --fix-citations` (D57): moves line hints to where the quoted text is now, and
 * anchors unquoted `path:line` citations with the text they cite today. Comments and layout of
 * the spec files are kept. Broken citations are left for a human. Returns what changed.
 */
export async function fixCitations(
  project: LoadedProject,
  ctx: CitationContext,
): Promise<{ file: string; owner: string; change: string }[]> {
  const entries = (await reviewCitations(project, ctx)).filter(
    (e) => e.state === 'moved' || e.state === 'unanchored',
  );
  const changes: { file: string; owner: string; change: string }[] = [];
  const byFile = new Map<string, CitationEntry[]>();
  for (const e of entries) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const [file, list] of byFile) {
    const doc = parseDocument(await readFile(file, 'utf8'));
    // An approval that matched before still matches the meaning after: anchoring and moving a
    // line hint don't change what the file says (D57), so the human's approval is kept.
    const before = doc.toJS() as Record<string, unknown>;
    const keepApproval = before.status === 'approved' && before.approvedHash === reviewHash(before);
    for (const e of list) {
      if (e.state === 'moved' && e.ref) {
        doc.setIn([...e.path, 'ref'], e.ref);
        changes.push({ file, owner: e.owner, change: `${e.citation.ref} → ${e.ref}` });
        continue;
      }
      const [, path = '', a = '0', b] = LINE_REF.exec(e.citation.ref) ?? [];
      const text = await repoFile(ctx.repoRoot, path);
      if (typeof text !== 'string') continue;
      const quote = quoteOf(text, Number(a), Number(b ?? a));
      if (!quote) continue;
      doc.setIn([...e.path, 'quote'], quote);
      changes.push({ file, owner: e.owner, change: `anchored ${e.citation.ref}` });
    }
    if (keepApproval) doc.set('approvedHash', reviewHash(doc.toJS()));
    await writeFile(file, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
  }
  return changes;
}

/**
 * A citation as it should be saved (D57): a `path:line` citation gets the text it cites today
 * as its quote; a quoted one whose text moved gets its line hint updated. Anything else, and
 * anything that can't be read, is returned unchanged (citation checks report problems).
 */
export async function anchorCitation(c: Citation, ctx: CitationContext): Promise<Citation> {
  if (!anchorable(c)) return c;
  if (c.quote) {
    const r = await resolveCitation(c, ctx);
    return r.state === 'moved' ? { ...c, ref: r.ref } : c;
  }
  const [, path = '', a = '0', b] = LINE_REF.exec(c.ref) ?? [];
  const text = await repoFile(ctx.repoRoot, path);
  if (typeof text !== 'string') return c;
  const quote = quoteOf(text, Number(a), Number(b ?? a));
  return quote ? { ...c, quote } : c;
}
