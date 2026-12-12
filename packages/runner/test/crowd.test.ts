// Crowd Roles (D52) on demo-social: 50 followers act through the http driver on the same shift
// clock as three UI Roles. A moderator removes a reply mid-wave; the thread counter and
// notifications break. Deterministic (seeded arrivals), never caught by single-role Runs.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RunningServer, startServer } from '@shakedown-dev/demo-social';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScripts, verifyRuns } from '../src/index.js';
import { tempDir } from './helpers.js';

let social: RunningServer;
let spec: string;

const login = (role: string, day: string) => `
  - { id: open-login, dayStep: ${day}, action: goto, url: /login }
  - { id: username, dayStep: ${day}, action: fill, target: { testid: login-username }, value: "\${data.users.${role}.username}" }
  - { id: password, dayStep: ${day}, action: fill, target: { testid: login-password }, value: "\${data.users.${role}.password}" }
  - { id: submit-login, dayStep: ${day}, action: click, target: { testid: login-submit } }`;

export const FILES: Record<string, string> = {
  [PRODUCT.configFile]: '', // written with the base URL below
  'roles/creator.yaml': 'kind: Role\nversion: 1\nid: creator\nname: Creator\n',
  'roles/page_admin.yaml': 'kind: Role\nversion: 1\nid: page_admin\nname: Page admin\n',
  'roles/moderator.yaml': 'kind: Role\nversion: 1\nid: moderator\nname: Moderator\n',
  'roles/follower.yaml': 'kind: Role\nversion: 1\nid: follower\nname: Follower\ncount: 50\n',
  'days/like-wave.yaml': `kind: Day
version: 1
id: like-wave
title: Spam removed from a pinned post during a like wave
variant: busy
roles: [page_admin, follower, moderator, creator]
steps:
  - { id: pin, role: page_admin, description: The page admin pins the glaze post. }
  - { id: like-reply, role: follower, description: Each follower signs in and likes the cobalt reply. }
  - { id: remove-spam, role: moderator, description: The moderator removes the cobalt reply (it links a spam shop). }
  - { id: check-notifications, role: creator, description: The creator opens notifications after the removal. }
timeline:
  - { name: post-pinned, by: page_admin, after: pin, unblocks: [{ role: follower, before: like-reply }] }
  - { name: first-like, by: follower, after: like-reply, unblocks: [{ role: moderator, before: remove-spam }] }
  - { name: reply-removed, by: moderator, after: remove-spam, unblocks: [{ role: creator, before: check-notifications }] }
`,
  'scripts/like-wave-page-admin.yaml': `kind: Script
version: 1
id: like-wave-page-admin
role: page_admin
day: like-wave
steps:${login('page_admin', 'pin')}
  - { id: pin, dayStep: pin, action: click, target: { testid: pin-post-1 } }
  - { id: pinned, dayStep: pin, action: expect, target: { testid: pinned-1 }, visible: true }
  - { id: post-pinned, dayStep: pin, action: signal, name: post-pinned }
`,
  'scripts/like-wave-follower.yaml': `kind: Script
version: 1
id: like-wave-follower
role: follower
day: like-wave
driver: http
steps:
  - { id: wait-pin, dayStep: like-reply, action: waitFor, signal: post-pinned }
  - id: login
    dayStep: like-reply
    action: request
    method: POST
    path: /login
    form: { username: "follower\${member.n}", password: "\${data.users.follower.password}" }
    status: 302
  - { id: like, dayStep: like-reply, action: request, method: POST, path: /replies/1/like }
  - { id: first-like, dayStep: like-reply, action: signal, name: first-like }
`,
  'scripts/like-wave-moderator.yaml': `kind: Script
version: 1
id: like-wave-moderator
role: moderator
day: like-wave
steps:${login('moderator', 'remove-spam')}
  - { id: wait-like, dayStep: remove-spam, action: waitFor, signal: first-like }
  - { id: reload, dayStep: remove-spam, action: goto, url: /feed }
  - { id: remove, dayStep: remove-spam, action: click, target: { testid: remove-reply-1 } }
  - { id: gone, dayStep: remove-spam, action: expect, target: { testid: reply-1 }, count: 0 }
  - { id: reply-removed, dayStep: remove-spam, action: signal, name: reply-removed }
`,
  'scripts/like-wave-creator.yaml': `kind: Script
version: 1
id: like-wave-creator
role: creator
day: like-wave
steps:${login('creator', 'check-notifications')}
  - { id: wait-removal, dayStep: check-notifications, action: waitFor, signal: reply-removed }
  - { id: open-notifications, dayStep: check-notifications, action: click, target: { testid: nav-notifications } }
  - { id: list, dayStep: check-notifications, action: expect, target: { testid: notifications }, visible: true }
`,
  'invariants/thread-likes-match.yaml': `kind: Invariant
version: 1
id: thread-likes-match
description: A thread's like counter equals the likes on the post and on its visible replies.
probe: { type: http, method: GET, path: /api/threads, select: threads }
assert:
  every: { field: likeCount, op: eq, value: { field: countedLikes } }
checkpoints: [reply-removed, end]
source: { kind: rolepack, ref: social-community/counters-match-rows }
`,
  'invariants/removed-reply-leftovers.yaml': `kind: Invariant
version: 1
id: removed-reply-leftovers
description: A removed reply keeps no likes and no notifications.
probe: { type: http, method: GET, path: /api/replies, select: replies }
assert:
  every: { field: leftovers, op: eq, value: 0 }
checkpoints: [end]
source: { kind: rolepack, ref: social-community/removed-content-has-no-leftovers }
`,
};

export async function writeSocialSpec(dir: string, baseUrl: string) {
  for (const [file, text] of Object.entries(FILES)) {
    await mkdir(join(dir, file, '..'), { recursive: true });
    await writeFile(
      join(dir, file),
      file === PRODUCT.configFile
        ? `kind: Project
version: 1
name: demo-social
baseUrl: ${baseUrl}
reset: { type: http, method: POST, path: /__reset }
data:
  users:
    creator: { username: creator1, password: demo-creator }
    page_admin: { username: admin1, password: demo-admin }
    moderator: { username: mod1, password: demo-mod }
    follower: { username: "follower\${member.n}", password: demo-follower }
`
        : text,
    );
  }
}

beforeAll(async () => {
  social = await startServer({ port: 0, allowReset: true });
  spec = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-crowd-`));
  await writeSocialSpec(spec, social.url);
});
afterAll(async () => {
  await social?.close();
});

describe('a crowd of 50 on the shift clock', () => {
  it('catches the collision, named by the failing invariants', async () => {
    const t0 = performance.now();
    const { result } = await runScripts({
      projectDir: spec,
      scripts: ['like-wave'],
      outDir: await tempDir(),
      mode: 'draft',
    });
    const seconds = Math.round((performance.now() - t0) / 100) / 10;
    console.log(`crowd of 50 + 3 UI Roles, one Run: ${seconds}s`);
    expect(result.shifts).toHaveLength(53);
    expect(result.shifts.filter((s) => s.role === 'follower')).toHaveLength(50);
    expect(result.shifts.every((s) => s.status === 'passed')).toBe(true);
    const broken = result.findings.filter((f) => f.kind === 'invariant').map((f) => f.title);
    expect(broken).toEqual([
      expect.stringContaining('Invariant "thread-likes-match" broken at reply-removed'),
      expect.stringContaining('Invariant "removed-reply-leftovers" broken at end'),
      expect.stringContaining('Invariant "thread-likes-match" broken at end'),
    ]);
    // Followers who arrived after the removal still liked the removed reply.
    const leftovers = result.invariants!.find((c) => c.id === 'removed-reply-leftovers')!;
    expect(leftovers.violations[0]).toMatchObject({ field: 'leftovers' });
    expect(Number(leftovers.violations[0]!.actual)).toBeGreaterThan(0);
  }, 300_000);

  it('never catches it in single-role Runs', async () => {
    for (const script of ['like-wave-follower', 'like-wave-moderator']) {
      const { result } = await runScripts({
        projectDir: spec,
        scripts: [script],
        outDir: await tempDir(),
        mode: 'draft',
      });
      expect(
        result.findings.filter((f) => f.kind === 'invariant'),
        script,
      ).toEqual([]);
    }
  }, 300_000);

  it('is identical over 10 runs', async () => {
    const t0 = performance.now();
    const v = await verifyRuns(
      { projectDir: spec, scripts: ['like-wave'], outDir: await tempDir(), mode: 'draft' },
      10,
    );
    console.log(`crowd of 50, --verify 10: ${Math.round((performance.now() - t0) / 100) / 10}s`);
    expect(v.stable).toBe(true);
  }, 900_000);
});
