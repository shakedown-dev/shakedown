const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|credential/i;

export const REDACTED = '[REDACTED]';

/** Collects string values stored under secret-looking keys (password, token, ...). */
export function collectSecrets(data: unknown, out = new Set<string>(), key = ''): Set<string> {
  if (typeof data === 'string') {
    if (SECRET_KEY.test(key) && data.length > 0) out.add(data);
  } else if (Array.isArray(data)) {
    for (const item of data) collectSecrets(item, out, key);
  } else if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) collectSecrets(v, out, k);
  }
  return out;
}

/** Replaces every known secret in `text`. Longest first, so overlapping secrets redact fully. */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (secret) out = out.split(secret).join(REDACTED);
  }
  return out;
}
