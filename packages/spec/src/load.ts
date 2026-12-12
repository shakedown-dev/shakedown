import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { DocumentKind, DocumentOf, SpecDocument } from './document.js';
import type { SpecIssue } from './errors.js';
import { parseSpec } from './parse.js';

export interface SpecProject {
  root: string;
  documents: SpecDocument[];
  issues: SpecIssue[];
}

export function documentsOf<K extends DocumentKind>(
  project: Pick<SpecProject, 'documents'>,
  kind: K,
): DocumentOf<K>[] {
  return project.documents.filter((d): d is DocumentOf<K> => d.kind === kind);
}

async function listYaml(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile() && /\.ya?ml$/i.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/**
 * Loads every YAML file under `root`, validates each one, then checks references between
 * them (Script → Role/Day, Day → Role, Script step → Day step).
 */
export async function loadSpecProject(root: string): Promise<SpecProject> {
  const files = await listYaml(root);
  const documents: SpecDocument[] = [];
  const issues: SpecIssue[] = [];

  for (const path of files) {
    const file = relative(process.cwd(), path).replaceAll('\\', '/');
    const result = parseSpec(await readFile(path, 'utf8'), file);
    if (result.ok) documents.push(result.document);
    else issues.push(...result.issues);
  }

  if (files.length === 0) {
    issues.push({ file: root, line: 0, column: 0, field: '', message: 'no .yaml files found' });
  }

  issues.push(...checkReferences(documents));
  return { root, documents, issues };
}

/** Cross-file checks. Locations are file-level since the documents are already parsed. */
export function checkReferences(documents: SpecDocument[]): SpecIssue[] {
  const issues: SpecIssue[] = [];
  const at = (file: string, field: string, message: string) =>
    issues.push({ file, line: 0, column: 0, field, message });

  const projects = documents.filter((d) => d.kind === 'Project');
  if (projects.length > 1) {
    for (const p of projects.slice(1)) at(p.file, 'kind', 'only one Project file is allowed');
  }

  const byKind = <K extends DocumentKind>(kind: K) =>
    documents.filter((d): d is DocumentOf<K> => d.kind === kind);

  const ids = new Map<string, string>();
  for (const doc of documents) {
    if (doc.kind === 'Project' || doc.kind === 'ProductMap') continue;
    const key = `${doc.kind}:${doc.value.id}`;
    const other = ids.get(key);
    if (other) at(doc.file, 'id', `duplicate ${doc.kind} id "${doc.value.id}" (also in ${other})`);
    ids.set(key, doc.file);
  }

  const roles = new Set(byKind('Role').map((r) => r.value.id));
  const days = new Map(byKind('Day').map((d) => [d.value.id, d.value]));

  for (const day of byKind('Day')) {
    day.value.roles.forEach((role, i) => {
      if (!roles.has(role)) at(day.file, `roles[${i}]`, `unknown Role "${role}"`);
    });
    day.value.steps.forEach((step, i) => {
      if (!day.value.roles.includes(step.role)) {
        at(day.file, `steps[${i}].role`, `Role "${step.role}" is not listed in this Day's roles`);
      }
    });
    const stepRole = new Map(day.value.steps.map((s) => [s.id, s.role]));
    const names = new Set<string>();
    day.value.timeline.forEach((entry, i) => {
      const where = `timeline[${i}]`;
      if (names.has(entry.name))
        at(day.file, `${where}.name`, `duplicate sync point "${entry.name}"`);
      names.add(entry.name);
      if (!day.value.roles.includes(entry.by))
        at(day.file, `${where}.by`, `Role "${entry.by}" is not listed in this Day's roles`);
      if (stepRole.get(entry.after) !== entry.by)
        at(day.file, `${where}.after`, `"${entry.after}" is not a step of Role "${entry.by}"`);
      entry.unblocks.forEach((u, j) => {
        if (stepRole.get(u.before) !== u.role)
          at(
            day.file,
            `${where}.unblocks[${j}].before`,
            `"${u.before}" is not a step of Role "${u.role}"`,
          );
      });
    });
  }

  for (const rec of byKind('Recording')) {
    if (!roles.has(rec.value.role)) at(rec.file, 'role', `unknown Role "${rec.value.role}"`);
  }

  for (const script of byKind('Script')) {
    const s = script.value;
    if (!roles.has(s.role)) at(script.file, 'role', `unknown Role "${s.role}"`);
    const day = s.day ? days.get(s.day) : undefined;
    if (s.day && !day) at(script.file, 'day', `unknown Day "${s.day}"`);
    s.steps.forEach((step, i) => {
      if (step.action === 'expect' && step.expectation) {
        const ds = day?.steps.find((d) => d.id === step.dayStep);
        if (!step.dayStep)
          at(script.file, `steps[${i}].expectation`, 'needs the step to name its dayStep');
        else if (ds && !ds.expectations.some((e) => e.id === step.expectation))
          at(
            script.file,
            `steps[${i}].expectation`,
            `unknown expectation "${step.expectation}" in Day step "${step.dayStep}"`,
          );
      }
      if (!step.dayStep) return;
      if (!s.day) {
        at(script.file, `steps[${i}].dayStep`, 'is set but the Script has no "day"');
      } else if (day && !day.steps.some((d) => d.id === step.dayStep)) {
        at(script.file, `steps[${i}].dayStep`, `unknown step "${step.dayStep}" in Day "${s.day}"`);
      }
    });
  }

  return issues;
}
