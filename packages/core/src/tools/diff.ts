/**
 * A small line diff (LCS), for showing Script and Day changes to reviewers and agents.
 * Unchanged runs are collapsed to keep it short.
 */
export function lineDiff(before: string, after: string, context = 2): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      (lcs[i] as number[])[j] =
        a[i] === b[j]
          ? ((lcs[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((lcs[i + 1] as number[])[j] as number, (lcs[i] as number[])[j + 1] as number);
  const ops: Array<{ op: ' ' | '-' | '+'; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: ' ', line: a[i] as string });
      i++;
      j++;
    } else if (((lcs[i + 1] as number[])[j] as number) >= ((lcs[i] as number[])[j + 1] as number)) {
      ops.push({ op: '-', line: a[i++] as string });
    } else ops.push({ op: '+', line: b[j++] as string });
  }
  while (i < n) ops.push({ op: '-', line: a[i++] as string });
  while (j < m) ops.push({ op: '+', line: b[j++] as string });
  if (!ops.some((o) => o.op !== ' ')) return '(no changes)';
  const keep = ops.map(() => false);
  ops.forEach((o, k) => {
    if (o.op === ' ') return;
    for (let x = Math.max(0, k - context); x <= Math.min(ops.length - 1, k + context); x++)
      keep[x] = true;
  });
  const out: string[] = [];
  let skipped = 0;
  ops.forEach((o, k) => {
    if (!keep[k]) {
      skipped++;
      return;
    }
    if (skipped) out.push(`  ... ${skipped} unchanged`);
    skipped = 0;
    out.push(`${o.op} ${o.line}`);
  });
  if (skipped) out.push(`  ... ${skipped} unchanged`);
  return out.join('\n');
}
