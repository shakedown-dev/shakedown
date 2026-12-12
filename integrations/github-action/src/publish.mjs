// Job 2 of the Action (D58): never checks out or runs the pull request's code. It reads the
// bundle job 1 wrote as data, hosts clips (public repos: an orphan assets branch; private
// repos: links to the workflow artifact), and creates or updates the one PR comment.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PR_COMMENT_MARKER } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import { publishAssets } from './assets.mjs';
import { github } from './github.mjs';
import { isGif, safeClipPath, sanitizeBody } from './sanitize.mjs';

const env = process.env;

/** The PR this run belongs to, from the event GitHub sent, never from the bundle. */
async function prNumber(gh, owner, repo, event) {
  if (event.pull_request?.number) return event.pull_request.number;
  const wr = event.workflow_run;
  if (wr) {
    const direct = wr.pull_requests?.[0]?.number;
    if (direct) return direct;
    // Fork PRs aren't listed on the workflow run: match the head commit among open PRs.
    const open = await gh.list(`/repos/${owner}/${repo}/pulls?state=open`, 500);
    return open.find((p) => p.head?.sha === wr.head_sha)?.number;
  }
  return undefined;
}

export async function publish(o = {}) {
  const token = o.token ?? env.SD_TOKEN ?? env.GITHUB_TOKEN;
  const [owner, repo] = (o.repository ?? env.GITHUB_REPOSITORY ?? '').split('/');
  if (!owner || !repo) throw new Error('GITHUB_REPOSITORY is missing');
  const gh = github({ token, ...(o.apiUrl ? { apiUrl: o.apiUrl } : {}) });
  const event = o.event ?? JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const bundle = resolve(o.bundle ?? env.SD_BUNDLE ?? 'pr-bundle');
  const number = await prNumber(gh, owner, repo, event);
  if (!number) {
    console.log('No open pull request for this run: nothing to comment on.');
    return { skipped: true };
  }
  const fork =
    o.fork ??
    Boolean(
      (event.pull_request ?? event.workflow_run)?.head?.repo?.full_name &&
        (event.pull_request ?? event.workflow_run).head.repo.full_name !== `${owner}/${repo}`,
    );
  const info = await gh.get(`/repos/${owner}/${repo}`);
  const embedSetting = o.embed ?? env.SD_EMBED ?? 'auto';
  const embedForks =
    (o.embedForkClips ?? env.SD_EMBED_FORK_CLIPS) === 'true' || o.embedForkClips === true;
  const embed = embedSetting !== 'never' && !info.private && (!fork || embedForks);
  const artifactUrl =
    o.artifactUrl ??
    env.SD_ARTIFACT_URL ??
    (env.GITHUB_SERVER_URL && env.SD_SOURCE_RUN_ID
      ? `${env.GITHUB_SERVER_URL}/${owner}/${repo}/actions/runs/${env.SD_SOURCE_RUN_ID}#artifacts`
      : undefined);

  const body = await readFile(join(bundle, 'comment.md'), 'utf8').catch(() => '');
  const clipFiles = (await readdir(join(bundle, 'clips')).catch(() => []))
    .map((f) => `clips/${f}`)
    .filter(safeClipPath);
  const urls = {};
  if (embed && clipFiles.length) {
    const files = [];
    for (const p of clipFiles) {
      const bytes = await readFile(join(bundle, p));
      if (!isGif(bytes)) continue;
      files.push({
        path: `pr-${number}/${env.SD_SOURCE_RUN_ID ?? env.GITHUB_RUN_ID ?? 'local'}/${p.slice(6)}`,
        bytes,
        pr: number,
        from: p,
      });
    }
    const hosted = await publishAssets(gh, {
      owner,
      repo,
      branch: o.assetsBranch ?? env.SD_ASSETS_BRANCH ?? `${PRODUCT.slug}-assets`,
      retentionDays: Number(o.retentionDays ?? env.SD_RETENTION_DAYS ?? 30),
      files,
    });
    for (const f of files) urls[f.from] = { href: hosted[f.path], embed: true };
  }
  const text = sanitizeBody(body.replaceAll(PR_COMMENT_MARKER, ''), {
    clipUrl: (p) =>
      urls[p] ??
      (artifactUrl && clipFiles.includes(p) ? { href: artifactUrl, embed: false } : undefined),
  });
  const final = `${PR_COMMENT_MARKER}\n${text.trimStart()}`;

  // One comment, updated in place: ours is the bot comment carrying the marker.
  const comments = await gh.list(`/repos/${owner}/${repo}/issues/${number}/comments`, 1000);
  const mine = comments.find(
    (c) =>
      c.user?.type === 'Bot' && typeof c.body === 'string' && c.body.startsWith(PR_COMMENT_MARKER),
  );
  if (mine) await gh.patch(`/repos/${owner}/${repo}/issues/comments/${mine.id}`, { body: final });
  else await gh.post(`/repos/${owner}/${repo}/issues/${number}/comments`, { body: final });
  console.log(
    `${mine ? 'Updated' : 'Posted'} the ${PRODUCT.name} comment on #${number}${embed ? ` with ${Object.keys(urls).length} embedded clip(s)` : ''}.`,
  );
  return { number, updated: Boolean(mine), embedded: Object.keys(urls).length, body: final };
}
