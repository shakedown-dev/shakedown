import { describe, expect, it } from 'vitest';
import { formatIssue, parseSpec } from '../src/index.js';

const script = (extra = '') => `kind: Script
version: 1
id: s1
role: cashier
${extra}steps:
  - { id: a, action: goto, url: /login }
`;

describe('parseSpec', () => {
  it('parses a valid Script and applies defaults', () => {
    const r = parseSpec(script(), 's.yaml');
    expect(r.ok).toBe(true);
    if (!r.ok || r.document.kind !== 'Script') throw new Error('expected Script');
    expect(r.document.value.status).toBe('draft');
    expect(r.document.value.seed).toBe(1);
    expect(r.document.value.steps[0]?.testLinks).toEqual([]);
  });

  it('reports YAML syntax errors with a line number', () => {
    const r = parseSpec('kind: Role\nid: [unclosed\n', 'bad.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.file).toBe('bad.yaml');
    expect(r.issues[0]?.line).toBeGreaterThan(0);
  });

  it('rejects an unknown kind and points at the kind field', () => {
    const r = parseSpec('version: 1\nkind: Widget\n', 'x.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ line: 2, field: 'kind' });
    expect(r.issues[0]?.message).toContain('unknown kind "Widget"');
  });

  it('locates a bad field inside a step: file, line and field path', () => {
    const text = `kind: Script
version: 1
id: s1
role: cashier
steps:
  - { id: a, action: goto, url: /login }
  - id: b
    action: click
    target: { css: ".btn" }
`;
    const r = parseSpec(text, 'scripts/s1.yaml');
    expect(r.ok).toBe(false);
    const issue = r.issues.find((i) => i.field.startsWith('steps[1].target'));
    expect(issue).toBeDefined();
    expect(issue?.line).toBe(9);
    if (!issue) throw new Error('no issue');
    expect(formatIssue(issue)).toMatch(/^scripts\/s1\.yaml:9:\d+ {2}steps\[1\]\.target/);
  });

  it('names unknown fields and points at the key', () => {
    const r = parseSpec(script('nickname: bob\n'), 'x.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ field: 'nickname', line: 5 });
    expect(r.issues[0]?.message).toBe('unknown field "nickname"');
  });

  it('requires approvedBy, approvedAt and approvedHash when approved', () => {
    const r = parseSpec(script('status: approved\n'), 'x.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.field).sort()).toEqual([
      'approvedAt',
      'approvedBy',
      'approvedHash',
    ]);
  });

  it('accepts an approved Script with reviewer, timestamp and content hash', () => {
    const r = parseSpec(
      script(
        'status: approved\napprovedBy: ana\napprovedAt: 2026-12-11T09:00:00Z\napprovedHash: 0123456789abcdef\n',
      ),
      'x.yaml',
    );
    expect(r.ok).toBe(true);
  });

  it('checks citation shapes and unique expectation ids in a Day', () => {
    const day = (exps: string) =>
      `kind: Day\nversion: 1\nid: d\ntitle: T\nroles: [r]\nsteps:\n  - id: s\n    role: r\n    description: x\n    expectations:\n${exps}`;
    const ok = parseSpec(
      day(
        '      - { id: a, says: x, source: { kind: code, ref: "src/a.ts:3-4" } }\n      - { id: b, says: y, source: { kind: rolepack, ref: "shop/stock" } }\n      - { id: c, says: z }\n',
      ),
      'd.yaml',
    );
    expect(ok.ok).toBe(true);
    const bad = parseSpec(
      day(
        '      - { id: a, says: x, source: { kind: code, ref: "src/a.ts" } }\n      - { id: a, says: y, source: { kind: test, ref: "no-hash" } }\n',
      ),
      'd.yaml',
    );
    if (bad.ok) throw new Error('expected issues');
    const text = bad.issues.map((i) => `${i.field}: ${i.message}`).join('\n');
    expect(text).toContain('must look like path/to/file:line');
    expect(text).toContain('must look like path/to/test-file#test name');
    expect(text).toContain('duplicate expectation id "a"');
  });

  it('hashes what a file says, not its review fields, comments or layout', () => {
    const a = parseSpec(script('status: draft\n'), 'a.yaml');
    const b = parseSpec(
      `# a comment\n${script('status: approved\napprovedBy: ana\napprovedAt: 2026-12-11T09:00:00Z\napprovedHash: 0123456789abcdef\n')}`,
      'b.yaml',
    );
    const c = parseSpec(script('status: draft\n').replace('/login', '/logout'), 'c.yaml');
    if (!a.ok || !b.ok || !c.ok) throw new Error('fixtures must parse');
    expect(a.document.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(b.document.hash).toBe(a.document.hash);
    expect(c.document.hash).not.toBe(a.document.hash);
  });

  it('rejects a text-only target', () => {
    const text = script().replace(
      '{ id: a, action: goto, url: /login }',
      '{ id: a, action: click, target: { text: "Sell" } }',
    );
    expect(parseSpec(text, 'x.yaml').ok).toBe(false);
  });

  it('requires exactly one check on expect steps', () => {
    const text = script().replace(
      '{ id: a, action: goto, url: /login }',
      '{ id: a, action: expect, target: { testid: t }, text: "1", visible: true }',
    );
    const r = parseSpec(text, 'x.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.message).toContain('exactly one of');
  });

  it('rejects duplicate step ids', () => {
    const text = `${script()}  - { id: a, action: goto, url: /stock }\n`;
    const r = parseSpec(text, 'x.yaml');
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.message).toContain('duplicate step id "a"');
  });
});

describe('test links', () => {
  const day = (links: string) => `kind: Day
version: 1
id: d1
title: A day
roles: [cashier]
steps:
  - id: s
    role: cashier
    description: does a thing
    testLinks: ${links}
`;

  it('accepts valid links', () => {
    const r = parseSpec(
      day('[{ kind: unit, ref: "test/a.test.ts#adds", source: static, confidence: 0.5 }]'),
      'd.yaml',
    );
    expect(r.ok).toBe(true);
  });

  it('rejects a ref without #name, an unknown source and confidence > 1', () => {
    const r = parseSpec(
      day('[{ kind: unit, ref: "test/a.test.ts", source: guess, confidence: 2 }]'),
      'd.yaml',
    );
    expect(r.ok).toBe(false);
    const fields = r.issues.map((i) => i.field);
    expect(fields).toContain('steps[0].testLinks[0].ref');
    expect(fields).toContain('steps[0].testLinks[0].source');
    expect(fields).toContain('steps[0].testLinks[0].confidence');
  });

  it('treats an empty list as a coverage gap (valid)', () => {
    expect(parseSpec(day('[]'), 'd.yaml').ok).toBe(true);
  });
});
