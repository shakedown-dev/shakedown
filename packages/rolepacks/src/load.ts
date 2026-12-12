import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { RolePack } from './schema.js';

export const PACKS_DIR = fileURLToPath(new URL('../packs', import.meta.url));

let cache: RolePack[] | undefined;

/** Every bundled pack, validated, sorted by id. Throws on an invalid pack file. */
export function loadRolePacks(dir: string = PACKS_DIR): RolePack[] {
  if (dir === PACKS_DIR && cache) return cache;
  const packs = readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .map((f) => {
      const r = RolePack.safeParse(parse(readFileSync(join(dir, f), 'utf8')));
      if (!r.success)
        throw new Error(
          `Invalid role pack ${f}: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
        );
      return r.data;
    });
  if (dir === PACKS_DIR) cache = packs;
  return packs;
}

export function getRolePack(id: string): RolePack | undefined {
  return loadRolePacks().find((p) => p.id === id);
}

/** What the code says about the app, reduced to words. */
export interface AppSignals {
  routes: string[];
  entities: string[];
  roles: string[];
}

export interface PackSuggestion {
  id: string;
  name: string;
  confidence: number;
  /** The words that matched, per kind. */
  matched: string[];
}

function words(values: string[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    for (const w of v.toLowerCase().split(/[^a-z0-9]+/)) {
      if (w.length < 3 || /^\d+$/.test(w)) continue;
      out.add(w);
      // naive singular: orders -> order, categories -> category
      if (w.endsWith('ies')) out.add(`${w.slice(0, -3)}y`);
      else if (w.endsWith('s') && !w.endsWith('ss')) out.add(w.slice(0, -1));
    }
  }
  return [...out];
}

function hits(found: string[], signals: string[]): string[] {
  const set = new Set<string>();
  for (const s of signals) {
    const parts = s.split('_');
    if (found.includes(s) || (parts.length > 1 && parts.every((p) => found.includes(p))))
      set.add(s);
  }
  return [...set];
}

/**
 * Ranks packs by how many of their signal words appear in the app's routes, entities and role
 * ids. Deterministic and explainable: the reasoning side confirms or overrides it.
 */
export function suggestRolePacks(signals: AppSignals, packs = loadRolePacks()): PackSuggestion[] {
  const routes = words(signals.routes);
  const entities = words(signals.entities);
  const roles = words(signals.roles);
  return packs
    .map((p) => {
      const r = hits(routes, p.signals.routes);
      const e = hits(entities, p.signals.entities);
      const o = hits(roles, p.signals.roles);
      const score = r.length + 2 * e.length + 3 * o.length;
      return {
        id: p.id,
        name: p.name,
        confidence: Math.round((score / (score + 6)) * 100) / 100,
        matched: [
          ...r.map((w) => `route:${w}`),
          ...e.map((w) => `entity:${w}`),
          ...o.map((w) => `role:${w}`),
        ],
      };
    })
    .sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));
}

/** A compact text view of a pack for the reasoning side. */
export function describeRolePack(p: RolePack, detail: 'short' | 'full' = 'short'): string {
  const lines = [`${p.id}: ${p.name}. ${p.description}`];
  lines.push(
    `  roles: ${p.roles.map((r) => `${r.id}${r.aliases.length ? ` (${r.aliases.join('/')})` : ''}`).join(', ')}`,
  );
  if (detail === 'short') return lines.join('\n');
  for (const r of p.roles) {
    lines.push(
      `  ${r.id}: goals: ${r.goals.join('; ')}${r.habits.length ? `. habits: ${r.habits.join('; ')}` : ''}`,
    );
  }
  lines.push('  typical days:');
  for (const d of p.days) {
    lines.push(
      `    ${d.role}/${d.variant}: ${d.title}. ${d.story}${d.edges.length ? ` Edges: ${d.edges.join('; ')}.` : ''}`,
    );
  }
  if (p.collisions.length) {
    lines.push('  collisions (multi-user, later):');
    for (const c of p.collisions) lines.push(`    ${c.roles.join(' + ')}: ${c.title}`);
  }
  if (p.rules.length) {
    lines.push('  business rules:');
    for (const r of p.rules) lines.push(`    ${r.id}: ${r.description}`);
  }
  return lines.join('\n');
}

/** Every business rule in the packs, as "<pack id>/<rule id>", for citations (D40). */
export function rolePackRuleIds(packs: RolePack[] = loadRolePacks()): Set<string> {
  return new Set(packs.flatMap((p) => p.rules.map((r) => `${p.id}/${r.id}`)));
}
