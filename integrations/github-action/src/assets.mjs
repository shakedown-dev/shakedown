// Clips for public repositories live on an orphan branch the Action manages (D58), so they
// embed inline in the PR comment. Every publish writes one parentless commit holding the files
// still inside the retention window: the branch never grows a history, old clips disappear.

const INDEX = 'index.json';

/**
 * Adds files to the assets branch and prunes old ones.
 * @param gh the client from github.mjs
 * @param {{ owner: string, repo: string, branch: string, retentionDays: number, maxFiles?: number,
 *   files: { path: string, bytes: Uint8Array, pr: number }[], now?: Date }} o
 * @returns {Promise<Record<string, string>>} raw URL per added path
 */
export async function publishAssets(gh, o) {
  const base = `/repos/${o.owner}/${o.repo}`;
  const now = o.now ?? new Date();
  let index = [];
  let exists = true;
  try {
    const f = await gh.get(`${base}/contents/${INDEX}?ref=${encodeURIComponent(o.branch)}`);
    index = JSON.parse(Buffer.from(f.content, 'base64').toString('utf8'));
    if (!Array.isArray(index)) index = [];
  } catch (e) {
    if (e.status !== 404) throw e;
    exists = false;
  }
  const cutoff = now.getTime() - o.retentionDays * 86_400_000;
  const added = [];
  for (const f of o.files) {
    const blob = await gh.post(`${base}/git/blobs`, {
      content: Buffer.from(f.bytes).toString('base64'),
      encoding: 'base64',
    });
    added.push({ path: f.path, sha: blob.sha, pr: f.pr, at: now.toISOString() });
  }
  const paths = new Set(added.map((a) => a.path));
  const kept = index
    .filter((e) => e && typeof e.path === 'string' && typeof e.sha === 'string')
    .filter((e) => Date.parse(e.at) >= cutoff && !paths.has(e.path));
  const all = [...kept, ...added].slice(-(o.maxFiles ?? 500));
  const indexBlob = await gh.post(`${base}/git/blobs`, {
    content: Buffer.from(`${JSON.stringify(all, null, 2)}\n`).toString('base64'),
    encoding: 'base64',
  });
  const tree = await gh.post(`${base}/git/trees`, {
    tree: [
      ...all.map((e) => ({ path: e.path, mode: '100644', type: 'blob', sha: e.sha })),
      { path: INDEX, mode: '100644', type: 'blob', sha: indexBlob.sha },
    ],
  });
  const commit = await gh.post(`${base}/git/commits`, {
    message: `Failure clips (${all.length} files, kept ${o.retentionDays} days)`,
    tree: tree.sha,
    parents: [],
  });
  if (exists)
    await gh.patch(`${base}/git/refs/heads/${o.branch}`, { sha: commit.sha, force: true });
  else await gh.post(`${base}/git/refs`, { ref: `refs/heads/${o.branch}`, sha: commit.sha });
  const raw = process.env.GITHUB_RAW_URL ?? 'https://raw.githubusercontent.com';
  return Object.fromEntries(
    added.map((a) => [a.path, `${raw}/${o.owner}/${o.repo}/${o.branch}/${a.path}`]),
  );
}
