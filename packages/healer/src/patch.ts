import type { Script, ScriptStep } from '@shakedown-dev/spec';

/**
 * What a healing patch may change (D43): only how steps find their elements (`target`), plus
 * new `waitFor` steps for an element. Never what a step does, what it types, or what it checks.
 * Returns the problems and the ids of the steps whose target changed.
 */
export function checkPatch(
  original: Script,
  patched: Script,
): { problems: string[]; changed: string[] } {
  const problems: string[] = [];
  for (const key of ['id', 'role', 'day', 'driver', 'seed'] as const) {
    if (JSON.stringify(original[key]) !== JSON.stringify(patched[key]))
      problems.push(`${key}: a healing patch can't change it`);
  }
  if (JSON.stringify(original.data) !== JSON.stringify(patched.data))
    problems.push("data: a healing patch can't change the Script's data");
  const without = (s: ScriptStep) => {
    const { target: _t, ...rest } = s as ScriptStep & { target?: unknown };
    return JSON.stringify(rest);
  };
  const changed: string[] = [];
  let j = 0;
  for (const [i, step] of original.steps.entries()) {
    // Skip inserted waits.
    while (
      j < patched.steps.length &&
      patched.steps[j]?.id !== step.id &&
      patched.steps[j]?.action === 'waitFor' &&
      !original.steps.some((o) => o.id === patched.steps[j]?.id)
    )
      j++;
    const p = patched.steps[j];
    if (!p || p.id !== step.id) {
      problems.push(`steps.${i}: step "${step.id}" is missing or moved; keep every step, in order`);
      continue;
    }
    if (p.action !== step.action)
      problems.push(`steps.${j}: "${step.id}" must stay a ${step.action}`);
    else if (without(p) !== without(step))
      problems.push(
        `steps.${j}: "${step.id}" may only change its target (not its value, check, expectation or dayStep)`,
      );
    const before = JSON.stringify((step as { target?: unknown }).target);
    const after = JSON.stringify((p as { target?: unknown }).target);
    if (before !== after) changed.push(step.id);
    j++;
  }
  for (const extra of patched.steps.slice(j))
    problems.push(`steps: "${extra.id}" is new; only waitFor steps for an element may be added`);
  for (const p of patched.steps) {
    if (!original.steps.some((o) => o.id === p.id) && (p.action !== 'waitFor' || !p.target))
      problems.push(`steps: "${p.id}" is new; only waitFor steps for an element may be added`);
  }
  if (!problems.length && !changed.length)
    problems.push('no target changed: a healing patch fixes how a step finds its element');
  return { problems: [...new Set(problems)], changed };
}
