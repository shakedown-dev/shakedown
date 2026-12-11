/** A problem in a spec file, located as precisely as possible. */
export interface SpecIssue {
  file: string;
  /** 1-based; 0 when the location is unknown. */
  line: number;
  column: number;
  /** Dotted field path, e.g. "steps[2].target". Empty for whole-file problems. */
  field: string;
  message: string;
}

export function formatIssue(issue: SpecIssue): string {
  const where = issue.line > 0 ? `${issue.file}:${issue.line}:${issue.column}` : issue.file;
  return issue.field ? `${where}  ${issue.field}: ${issue.message}` : `${where}  ${issue.message}`;
}

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out ? `.${String(part)}` : String(part);
  }
  return out;
}

export class SpecError extends Error {
  readonly issues: SpecIssue[];
  constructor(issues: SpecIssue[]) {
    super(issues.map(formatIssue).join('\n'));
    this.name = 'SpecError';
    this.issues = issues;
  }
}
