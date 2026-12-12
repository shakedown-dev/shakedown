import type { AgentIssue } from './agent.js';

/** "buyer" from "buyer/checkout" or "follower #7" from "follower#07/like". */
export function roleOf(shift: string): string {
  const head = shift.split('/')[0] ?? shift;
  const m = /^(.*)#0*(\d+)$/.exec(head);
  return m ? `${m[1]} #${m[2]}` : head;
}

const where = (i: AgentIssue) => (i.likely[0] ? ` Look at ${i.likely[0]}.` : '');

const checkpointName = (c: string) =>
  c === 'end' ? 'the end of the Day' : c.startsWith('tick:') ? c : `sync point "${c}"`;

/**
 * One or two plain sentences from the evidence alone (D55): what was expected, what happened,
 * where. No AI: the same Run always gets the same words.
 */
export function plainSummary(i: AgentIssue): string {
  if (i.invariant) {
    const v = i.invariant;
    const lead =
      i.kind === 'finding'
        ? `The rule "${v.says}" did not hold at ${checkpointName(v.checkpoint)}`
        : `The unconfirmed rule "${v.says}" did not hold at ${checkpointName(v.checkpoint)}`;
    const roles = v.before?.length
      ? ` while ${[...new Set(v.before.map((b) => b.split(':')[0]))].join(', ')} acted together`
      : '';
    const first = v.firstBroken ? ` It first broke right after ${v.firstBroken}.` : '';
    return `${lead}${roles}: ${i.what}.${first}${where(i)}`;
  }
  const who = roleOf(i.shift);
  const at = `at step "${i.step}"${i.dayStep ? ` (${i.dayStep})` : ''}`;
  if (i.drift)
    return `${who} could not find the element ${at}: the screen changed (a lookalike is there, as if renamed or moved). Heal the Script; the app may be fine.`;
  const missing = i.actual === undefined || i.actual.startsWith('(nothing');
  if (i.expected !== undefined && !missing) {
    const because = i.expectation ? ` because "${i.expectation.says}"` : '';
    const lead = i.kind === 'needs-look' ? 'The Day expected' : `${who} expected`;
    return `${lead} ${JSON.stringify(i.expected)}${because} ${at}, but the screen showed ${JSON.stringify(i.actual)}.${where(i)}`;
  }
  const after = i.after ? `, right after ${i.after}` : '';
  return `${who} got stuck ${at}${after}: ${i.what}.${where(i)}`;
}
