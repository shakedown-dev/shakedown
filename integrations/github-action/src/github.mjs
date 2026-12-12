// A small GitHub REST client on fetch (no dependencies). The base URL comes from
// GITHUB_API_URL, so the local harness can point it at a fake server.

export class GitHubError extends Error {
  constructor(status, method, path, body) {
    super(`GitHub ${method} ${path}: ${status} ${String(body).slice(0, 300)}`);
    this.status = status;
  }
}

export function github({ token, apiUrl = process.env.GITHUB_API_URL ?? 'https://api.github.com' }) {
  if (!token) throw new Error('A GitHub token is required (the job token: secrets.GITHUB_TOKEN).');
  const call = async (method, path, body, retry = true) => {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }).catch((e) => {
      // A pooled connection the server already closed: one retry on a fresh one.
      if (
        retry &&
        /ECONNRESET|socket|other side closed/i.test(
          `${e.cause?.code ?? ''} ${e.cause?.message ?? e.message}`,
        )
      )
        return undefined;
      throw e;
    });
    if (!res) return call(method, path, body, false);
    const text = await res.text();
    if (!res.ok) throw new GitHubError(res.status, method, path, text);
    return text ? JSON.parse(text) : undefined;
  };
  return {
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    patch: (path, body) => call('PATCH', path, body),
    /** Every page of a list endpoint (100 per page, at most `max` items). */
    async list(path, max = 1000) {
      const out = [];
      for (let page = 1; out.length < max; page++) {
        const sep = path.includes('?') ? '&' : '?';
        const items = await call('GET', `${path}${sep}per_page=100&page=${page}`);
        const arr = Array.isArray(items) ? items : (items?.artifacts ?? items?.workflow_runs ?? []);
        out.push(...arr);
        if (arr.length < 100) break;
      }
      return out.slice(0, max);
    },
  };
}
