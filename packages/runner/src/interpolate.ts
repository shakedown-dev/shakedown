const PATTERN = /\$\{\s*data\.([A-Za-z0-9_.-]+)\s*\}/g;

function lookup(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Replaces ${data.a.b} with values from `data`. Unknown paths are collected, not guessed. */
export function interpolate(text: string, data: unknown, missing: string[] = []): string {
  return text.replace(PATTERN, (whole, path: string) => {
    const value = lookup(data, path);
    if (value === undefined || value === null || typeof value === 'object') {
      missing.push(`data.${path}`);
      return whole;
    }
    return String(value);
  });
}
