import { dirname, resolve } from 'node:path';
import type { LoadedProject } from '@shakedown-dev/core';
import { explainSelection } from './explain.js';
import { changedFiles } from './git.js';
import { type Selection, selectAffected } from './select.js';

export interface AffectedOptions {
  project: LoadedProject;
  /** Compare against this git ref instead of HEAD (the working tree is always included). */
  base?: string;
  /** The app's repo root. Default: the folder that holds the spec folder. */
  repoRoot?: string;
}

export interface Affected {
  selection: Selection;
  /** Script ids to run. */
  scripts: string[];
  explanation: string;
}

/** The diff, the selection and its explanation in one call, for the CLI and MCP. */
export async function affectedScripts(options: AffectedOptions): Promise<Affected> {
  const repoRoot = options.repoRoot ?? dirname(resolve(options.project.root));
  const changes = await changedFiles({ repoRoot, ...(options.base ? { base: options.base } : {}) });
  const selection = await selectAffected({
    repoRoot,
    project: options.project,
    ...(options.project.productMap ? { productMap: options.project.productMap } : {}),
    changes,
  });
  return {
    selection,
    scripts: selection.scripts.map((s) => s.id),
    explanation: explainSelection(selection),
  };
}
