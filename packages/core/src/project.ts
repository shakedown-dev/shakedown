import {
  type Day,
  documentsOf,
  type Invariant,
  loadSpecProject,
  type ProductMap,
  type ProjectConfig,
  type Recording,
  type Role,
  type Script,
  type SpecIssue,
} from '@shakedown-dev/spec';

/** An approval that no longer matches the file: it was edited after a human approved it. */
export interface StaleApproval {
  kind: 'Day' | 'Script';
  id: string;
  file: string;
  approvedBy: string;
  approvedAt: string;
}

export interface LoadedProject {
  root: string;
  config: ProjectConfig | undefined;
  configFile: string | undefined;
  productMap: ProductMap | undefined;
  roles: Map<string, Role>;
  /** Days by id. A stale approval is already turned back into `draft` here (D39). */
  days: Map<string, Day>;
  dayFiles: Map<string, string>;
  /** Scripts by id. A stale approval is already turned back into `draft` here (D39). */
  scripts: Map<string, { file: string; script: Script }>;
  invariants: Map<string, Invariant>;
  invariantFiles: Map<string, string>;
  /** Recordings of real use by id (S11), with their files. */
  recordings: Map<string, { file: string; recording: Recording }>;
  /** Files whose approval no longer matches their content. */
  staleApprovals: StaleApproval[];
  issues: SpecIssue[];
}

/**
 * Treats an approved file whose content changed since approval as a draft (D39), so `ci` and
 * `signoff` refuse it until a human approves the new content.
 */
function effective<T extends Day | Script>(
  kind: 'Day' | 'Script',
  value: T,
  hash: string,
  file: string,
  stale: StaleApproval[],
): T {
  if (value.status !== 'approved' || value.approvedHash === hash) return value;
  stale.push({
    kind,
    id: value.id,
    file,
    approvedBy: value.approvedBy ?? '?',
    approvedAt: value.approvedAt ?? '?',
  });
  return { ...value, status: 'draft' };
}

/** Loads and validates every spec file under a spec folder. */
export async function loadProject(root: string): Promise<LoadedProject> {
  const project = await loadSpecProject(root);
  const config = documentsOf(project, 'Project')[0];
  const staleApprovals: StaleApproval[] = [];
  const days = documentsOf(project, 'Day').map((d) => ({
    file: d.file,
    value: effective('Day', d.value, d.hash, d.file, staleApprovals),
  }));
  const scripts = documentsOf(project, 'Script').map((d) => ({
    file: d.file,
    script: effective('Script', d.value, d.hash, d.file, staleApprovals),
  }));
  return {
    root,
    config: config?.value,
    configFile: config?.file,
    productMap: documentsOf(project, 'ProductMap')[0]?.value,
    roles: new Map(documentsOf(project, 'Role').map((d) => [d.value.id, d.value])),
    days: new Map(days.map((d) => [d.value.id, d.value])),
    dayFiles: new Map(days.map((d) => [d.value.id, d.file])),
    scripts: new Map(scripts.map((s) => [s.script.id, s])),
    invariants: new Map(documentsOf(project, 'Invariant').map((d) => [d.value.id, d.value])),
    invariantFiles: new Map(documentsOf(project, 'Invariant').map((d) => [d.value.id, d.file])),
    recordings: new Map(
      documentsOf(project, 'Recording').map((d) => [
        d.value.id,
        { file: d.file, recording: d.value },
      ]),
    ),
    staleApprovals,
    issues: project.issues,
  };
}

/** Every check a person marked while recording, as "<recording id>#<check id>" (citations). */
export function recordingCheckIds(project: Pick<LoadedProject, 'recordings'>): Set<string> {
  const out = new Set<string>();
  for (const [id, { recording }] of project.recordings)
    for (const c of recording.checks) out.add(`${id}#${c.id}`);
  return out;
}
