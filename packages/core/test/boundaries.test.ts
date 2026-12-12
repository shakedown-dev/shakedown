/**
 * Enforces the core rule: no LLM in the run loop.
 * The deterministic packages may never depend on, or import, the AI packages or any LLM SDK,
 * directly or through another workspace package.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

export const DETERMINISTIC = [
  '@shakedown-dev/spec',
  '@shakedown-dev/core',
  '@shakedown-dev/drivers',
  '@shakedown-dev/runner',
  '@shakedown-dev/invariants',
  '@shakedown-dev/report',
  '@shakedown-dev/export',
  '@shakedown-dev/select',
];

/**
 * The perception layer (token-efficient views of a screen) exists for AI packages only. The
 * Runner and every other deterministic package must never use it, even though it holds no
 * model calls itself. Only these packages may depend on it.
 */
export const PERCEPTION = '@shakedown-dev/perception';
export const PERCEPTION_USERS = [
  '@shakedown-dev/discovery',
  '@shakedown-dev/compiler',
  '@shakedown-dev/healer',
  '@shakedown-dev/recorder',
  // The MCP server exposes perception as tools to the user's coding agent.
  '@shakedown-dev/mcp',
];

export const AI_PACKAGES = [
  '@shakedown-dev/models',
  '@shakedown-dev/discovery',
  '@shakedown-dev/planner',
  '@shakedown-dev/compiler',
  '@shakedown-dev/recorder',
  '@shakedown-dev/triage',
  '@shakedown-dev/healer',
];

const LLM_SDK = [
  /^@anthropic-ai\//,
  /^openai$/,
  /^@openai\//,
  /^@google\/genai$/,
  /^@google\/generative-ai$/,
  /^@ai-sdk\//,
  /^ai$/,
  /^langchain$/,
  /^@langchain\//,
  /^@mistralai\//,
  /^cohere-ai$/,
  /^ollama$/,
  /^@aws-sdk\/client-bedrock/,
];

const forbidden = (name: string) =>
  AI_PACKAGES.includes(name) || name === PERCEPTION || LLM_SDK.some((r) => r.test(name));

interface Pkg {
  name: string;
  dir: string;
  deps: string[];
}

function workspacePackages(): Map<string, Pkg> {
  const out = new Map<string, Pkg>();
  for (const group of ['apps', 'packages', 'examples']) {
    const base = join(ROOT, group);
    for (const entry of readdirSync(base)) {
      const dir = join(base, entry);
      try {
        const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        out.set(json.name, {
          name: json.name,
          dir,
          deps: Object.keys({
            ...json.dependencies,
            ...json.devDependencies,
            ...json.peerDependencies,
            ...json.optionalDependencies,
          }),
        });
      } catch {
        // not a package
      }
    }
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      if (entry === 'node_modules' || entry === 'dist') continue;
      const p = join(d, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(m|c)?[jt]sx?$/.test(entry)) out.push(p);
    }
  };
  for (const sub of ['src', 'test']) {
    try {
      walk(join(dir, sub));
    } catch {
      // folder missing
    }
  }
  return out;
}

const IMPORT_RE =
  /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

function bareName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? spec);
}

describe('package boundaries: no LLM in the run loop', () => {
  const pkgs = workspacePackages();

  it('finds the deterministic packages in the workspace', () => {
    expect(pkgs.has('@shakedown-dev/core')).toBe(true);
    expect(pkgs.has('@shakedown-dev/spec')).toBe(true);
  });

  for (const name of DETERMINISTIC) {
    it(`${name} does not depend on AI packages or LLM SDKs, even transitively`, () => {
      const pkg = pkgs.get(name);
      if (!pkg) return; // package not created yet
      const seen = new Set<string>();
      const stack: Array<{ name: string; path: string[] }> = [{ name, path: [name] }];
      const violations: string[] = [];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || seen.has(cur.name)) continue;
        seen.add(cur.name);
        for (const dep of pkgs.get(cur.name)?.deps ?? []) {
          if (forbidden(dep)) violations.push([...cur.path, dep].join(' -> '));
          if (pkgs.has(dep)) stack.push({ name: dep, path: [...cur.path, dep] });
        }
      }
      expect(violations).toEqual([]);
    });

    it(`${name} source does not import AI packages or LLM SDKs`, () => {
      const pkg = pkgs.get(name);
      if (!pkg) return;
      const violations: string[] = [];
      for (const file of sourceFiles(pkg.dir)) {
        if (file.endsWith('boundaries.test.ts')) continue;
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(IMPORT_RE)) {
          const spec = m[1] ?? m[2] ?? m[3] ?? '';
          if (forbidden(bareName(spec))) violations.push(`${file}: ${spec}`);
        }
      }
      expect(violations).toEqual([]);
    });
  }

  it('only AI packages that look at screens may depend on perception', () => {
    const violations: string[] = [];
    for (const pkg of pkgs.values()) {
      if (pkg.name === PERCEPTION || PERCEPTION_USERS.includes(pkg.name)) continue;
      if (pkg.deps.includes(PERCEPTION)) violations.push(`${pkg.name} depends on ${PERCEPTION}`);
      for (const file of sourceFiles(pkg.dir)) {
        if (file.endsWith('boundaries.test.ts')) continue;
        for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
          if (bareName(m[1] ?? m[2] ?? m[3] ?? '') === PERCEPTION) violations.push(file);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('the checker catches a forbidden import', () => {
    const sample =
      "import { x } from '@shakedown-dev/models';\nconst a = await import('openai');\nimport { t } from '@shakedown-dev/perception/tree';";
    const found = [...sample.matchAll(IMPORT_RE)].map((m) => bareName(m[1] ?? m[2] ?? ''));
    expect(found.filter(forbidden)).toEqual([
      '@shakedown-dev/models',
      'openai',
      '@shakedown-dev/perception',
    ]);
  });
});
