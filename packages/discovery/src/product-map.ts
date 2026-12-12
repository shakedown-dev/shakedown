import { Id, ProductMap, type Provenance } from '@shakedown-dev/spec';
import { z } from 'zod';
import type { ScanResult } from './scan.js';

/** The Product Map that static analysis alone supports. Every entry is `static` with a source. */
export function staticProductMap(scan: ScanResult, appName: string): ProductMap {
  return ProductMap.parse({
    kind: 'ProductMap',
    version: 1,
    app: { name: appName },
    roles: scan.roles.map((r) => ({
      id: r.id,
      provenance: 'static',
      ...(r.sources[0] ? { source: r.sources[0] } : {}),
    })),
    routes: scan.routes.map((r) => ({
      method: r.method,
      path: r.path,
      roles: r.roles,
      provenance: 'static',
      source: r.source,
    })),
    dataModel: scan.entities.map((e) => ({
      entity: e.entity,
      fields: e.fields,
      provenance: 'static',
      source: e.source,
    })),
    tests: scan.tests.map((t) => ({
      kind: t.kind,
      ref: t.ref,
      provenance: 'static',
      source: t.source,
    })),
    docs: scan.docs,
  });
}

/**
 * What the reasoning side submits: only its additions. Static entries are kept by Shakedown,
 * so the agent never re-types them (fewer tokens) and can never relabel a guess as static.
 */
export const ProductMapSubmission = z.strictObject({
  app: z.strictObject({ name: z.string().min(1).optional(), description: z.string().min(1) }),
  features: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().min(1),
        routes: z.array(z.string()).default([]),
        roles: z.array(Id).default([]),
      }),
    )
    .min(1),
  roles: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().min(1).optional(),
        permissions: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  routes: z
    .array(
      z.strictObject({
        method: z.string().optional(),
        path: z.string().min(1),
        roles: z.array(Id).default([]),
      }),
    )
    .default([]),
  dataModel: z
    .array(z.strictObject({ entity: z.string().min(1), fields: z.array(z.string()).default([]) }))
    .default([]),
  rolePacks: z
    .array(
      z.strictObject({
        id: Id,
        confidence: z.number().min(0).max(1),
        reason: z.string().optional(),
      }),
    )
    .default([]),
});
export type ProductMapSubmission = z.infer<typeof ProductMapSubmission>;

const AI: Provenance = 'ai';

/** Static entries win; the submission names and describes them and adds what analysis missed. */
export function mergeProductMap(base: ProductMap, sub: ProductMapSubmission): ProductMap {
  const roles = base.roles.map((r) => {
    const extra = sub.roles.find((s) => s.id === r.id);
    return extra
      ? {
          ...r,
          ...(extra.name ? { name: extra.name } : {}),
          permissions: [...new Set([...r.permissions, ...extra.permissions])],
        }
      : r;
  });
  for (const s of sub.roles) {
    if (!roles.some((r) => r.id === s.id)) roles.push({ ...s, provenance: AI });
  }
  const routeKey = (r: { method?: string | undefined; path: string }) =>
    `${(r.method ?? '').toUpperCase()} ${r.path}`;
  const routes = [...base.routes];
  for (const s of sub.routes) {
    const same = routes.find((r) => routeKey(r) === routeKey(s));
    if (same) {
      if (same.roles.length === 0 && s.roles.length) same.roles = s.roles;
    } else routes.push({ ...s, provenance: AI });
  }
  const dataModel = [...base.dataModel];
  for (const s of sub.dataModel) {
    if (!dataModel.some((d) => d.entity === s.entity)) dataModel.push({ ...s, provenance: AI });
  }
  return ProductMap.parse({
    ...base,
    app: { name: sub.app.name ?? base.app.name, description: sub.app.description },
    features: sub.features.map((f) => ({ ...f, provenance: AI })),
    roles,
    routes,
    dataModel,
    rolePacks: sub.rolePacks.map((p) => ({ ...p, provenance: AI })),
  });
}

/** Compact, token-cheap text of a scan, for the reasoning side. */
export function summarizeScan(scan: ScanResult, limits = { routes: 60, tests: 40 }): string {
  const out: string[] = [];
  out.push(`stack: ${scan.stack.join(', ') || 'unknown'}   files scanned: ${scan.filesScanned}`);
  out.push(
    `ui test ids: ${scan.testIds.count} in ${scan.testIds.files} file(s)${scan.testIds.count === 0 ? '  (Scripts will fall back to role + name targets)' : ''}`,
  );
  out.push('', `roles found in permission checks (${scan.roles.length}):`);
  for (const r of scan.roles) out.push(`  ${r.id}  ${r.sources[0] ?? ''}`);
  out.push('', `routes (${scan.routes.length}):`);
  for (const r of scan.routes.slice(0, limits.routes)) {
    out.push(
      `  ${r.method} ${r.path}  ${r.source}${r.roles.length ? `  roles: ${r.roles.join(', ')}` : ''}`,
    );
  }
  if (scan.routes.length > limits.routes)
    out.push(`  ... ${scan.routes.length - limits.routes} more`);
  out.push('', `data model (${scan.entities.length}):`);
  for (const e of scan.entities) out.push(`  ${e.entity}(${e.fields.join(', ')})  ${e.source}`);
  const byKind = { unit: 0, integration: 0, e2e: 0 };
  for (const t of scan.tests) byKind[t.kind]++;
  out.push(
    '',
    `tests (${scan.tests.length}): unit ${byKind.unit}, integration ${byKind.integration}, e2e ${byKind.e2e}`,
  );
  for (const t of scan.tests.slice(0, limits.tests)) out.push(`  ${t.kind[0]} ${t.ref}`);
  if (scan.tests.length > limits.tests) out.push(`  ... ${scan.tests.length - limits.tests} more`);
  if (scan.docs.length) {
    out.push('', 'docs:');
    for (const d of scan.docs.slice(0, 15))
      out.push(`  ${d.path}${d.title ? `  "${d.title}"` : ''}`);
  }
  return out.join('\n');
}
