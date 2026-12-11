import {
  type Day,
  documentsOf,
  type Invariant,
  loadSpecProject,
  type ProjectConfig,
  type Role,
  type Script,
  type SpecIssue,
} from '@shakedown-dev/spec';

export interface LoadedProject {
  root: string;
  config: ProjectConfig | undefined;
  configFile: string | undefined;
  roles: Map<string, Role>;
  days: Map<string, Day>;
  scripts: Map<string, { file: string; script: Script }>;
  invariants: Map<string, Invariant>;
  issues: SpecIssue[];
}

/** Loads and validates every spec file under a Shakedown folder. */
export async function loadProject(root: string): Promise<LoadedProject> {
  const project = await loadSpecProject(root);
  const config = documentsOf(project, 'Project')[0];
  return {
    root,
    config: config?.value,
    configFile: config?.file,
    roles: new Map(documentsOf(project, 'Role').map((d) => [d.value.id, d.value])),
    days: new Map(documentsOf(project, 'Day').map((d) => [d.value.id, d.value])),
    scripts: new Map(
      documentsOf(project, 'Script').map((d) => [d.value.id, { file: d.file, script: d.value }]),
    ),
    invariants: new Map(documentsOf(project, 'Invariant').map((d) => [d.value.id, d.value])),
    issues: project.issues,
  };
}
