import type { Selection } from './select.js';

/** A short, readable explanation of a selection, for the terminal and MCP. */
export function explainSelection(sel: Selection, options: { maxReasons?: number } = {}): string {
  const max = options.maxReasons ?? 2;
  const lines: string[] = [];
  if (sel.all) {
    lines.push('Running everything: a change could affect any Day.');
    for (const u of sel.unsure) lines.push(`  ! ${u.path}: ${u.why}`);
  }
  if (!sel.scripts.length && !sel.days.length) {
    lines.push('Nothing affected: no Day or Script uses what changed.');
  } else if (!sel.all) {
    lines.push(`Affected: ${sel.days.length} Day(s), ${sel.scripts.length} Script(s).`);
    for (const d of sel.days) {
      lines.push(`  Day ${d.id}`);
      for (const r of d.reasons.slice(0, max)) lines.push(`    because ${r}`);
      if (d.reasons.length > max) lines.push(`    (+${d.reasons.length - max} more)`);
    }
    const daySet = new Set(sel.days.map((d) => d.id));
    for (const s of sel.scripts) {
      const own = s.reasons.filter(
        (r) => !sel.days.some((d) => daySet.has(d.id) && d.reasons.includes(r)),
      );
      if (!own.length) continue;
      lines.push(`  Script ${s.id}`);
      for (const r of own.slice(0, max)) lines.push(`    because ${r}`);
    }
  }
  if (sel.ignored.length)
    lines.push(`Not affecting runs: ${sel.ignored.map((i) => `${i.path} (${i.why})`).join('; ')}`);
  return lines.join('\n');
}
