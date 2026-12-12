const PATTERN = /\$\{\s*data\.([A-Za-z0-9_.-]+)\s*\}/g;
const MEMBER = /\$\{\s*member\.(n|id|pad)\s*\}/g;

function lookup(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * Replaces ${data.a.b} with values from `data`, then ${member.n|id|pad} for a crowd member
 * (D52), also inside data values (e.g. a username "follower${member.n}"). Unknown paths are
 * collected, not guessed. Outside a crowd, member references are left as they are and reported.
 */
export function interpolate(text: string, data: unknown, missing: string[] = []): string {
  const withData = text.replace(PATTERN, (whole, path: string) => {
    const value = lookup(data, path);
    if (value === undefined || value === null || typeof value === 'object') {
      missing.push(`data.${path}`);
      return whole;
    }
    return String(value);
  });
  const member = (data as { member?: Record<string, string> } | undefined)?.member;
  return withData.replace(MEMBER, (whole, key: string) => {
    const v = member?.[key];
    if (v === undefined) {
      missing.push(`member.${key} (only in a crowd Role's Script)`);
      return whole;
    }
    return v;
  });
}
