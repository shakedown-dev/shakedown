// A fake GitHub REST API with just what the Action uses: repository info, issue comments,
// open pulls, git blobs/trees/commits/refs and contents. Enough to run both jobs locally.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

export async function fakeGitHub({
  owner = 'acme',
  repo = 'shop',
  private: isPrivate = false,
} = {}) {
  const state = {
    comments: [],
    pulls: [],
    blobs: new Map(),
    trees: new Map(),
    commits: new Map(),
    refs: new Map(),
    calls: [],
  };
  let id = 1;
  const sha = (x) =>
    createHash('sha1')
      .update(JSON.stringify(x) + id++)
      .digest('hex');
  const base = `/repos/${owner}/${repo}`;
  const server = createServer((req, res) =>
    handle(req, res).catch((e) => {
      console.error('fake GitHub:', e);
      res.writeHead(500);
      res.end(String(e));
    }),
  );
  const handle = async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : undefined;
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    state.calls.push(`${req.method} ${path}`);
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(data === undefined ? '' : JSON.stringify(data));
    };
    if (req.headers.authorization !== 'Bearer test-token')
      return send(401, { message: 'Bad credentials' });
    const page = (list) => {
      const n = Number(url.searchParams.get('page') ?? 1);
      const per = Number(url.searchParams.get('per_page') ?? 30);
      return list.slice((n - 1) * per, n * per);
    };
    if (req.method === 'GET' && path === base)
      return send(200, { full_name: `${owner}/${repo}`, private: isPrivate });
    let m = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(path);
    if (m && req.method === 'GET')
      return send(200, page(state.comments.filter((c) => c.issue === Number(m[1]))));
    if (m && req.method === 'POST') {
      const c = {
        id: id++,
        issue: Number(m[1]),
        body: json.body,
        user: { login: 'github-actions[bot]', type: 'Bot' },
      };
      state.comments.push(c);
      return send(201, c);
    }
    m = /^\/repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/.exec(path);
    if (m && req.method === 'PATCH') {
      const c = state.comments.find((x) => x.id === Number(m[1]));
      if (!c) return send(404, {});
      c.body = json.body;
      return send(200, c);
    }
    if (req.method === 'GET' && path === `${base}/pulls`) return send(200, page(state.pulls));
    if (req.method === 'POST' && path === `${base}/git/blobs`) {
      const s = sha(json);
      state.blobs.set(s, Buffer.from(json.content, 'base64'));
      return send(201, { sha: s });
    }
    if (req.method === 'POST' && path === `${base}/git/trees`) {
      const s = sha(json);
      state.trees.set(s, json.tree);
      return send(201, { sha: s });
    }
    if (req.method === 'POST' && path === `${base}/git/commits`) {
      const s = sha(json);
      state.commits.set(s, json);
      return send(201, { sha: s });
    }
    if (req.method === 'POST' && path === `${base}/git/refs`) {
      if (state.refs.has(json.ref)) return send(422, { message: 'Reference already exists' });
      state.refs.set(json.ref, json.sha);
      return send(201, {});
    }
    m = /^\/repos\/[^/]+\/[^/]+\/git\/refs\/(heads\/.+)$/.exec(path);
    if (m && req.method === 'PATCH') {
      if (!state.refs.has(`refs/${m[1]}`)) return send(422, {});
      state.refs.set(`refs/${m[1]}`, json.sha);
      return send(200, {});
    }
    m = /^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(path);
    if (m && req.method === 'GET') {
      const file = branchFile(url.searchParams.get('ref'), m[1]);
      return file
        ? send(200, { content: file.toString('base64'), encoding: 'base64' })
        : send(404, {});
    }
    return send(404, { message: `fake: no route ${req.method} ${path}` });
  };
  const branchFile = (branch, file) => {
    const commit = state.commits.get(state.refs.get(`refs/heads/${branch}`));
    const entry = commit && state.trees.get(commit.tree)?.find((e) => e.path === file);
    return entry ? state.blobs.get(entry.sha) : undefined;
  };
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    branchFile,
    close: () => new Promise((r) => server.close(r)),
  };
}
