import { isNode, LineCounter, parseDocument } from 'yaml';
import type { z } from 'zod';
import { DOCUMENT_KINDS, type DocumentKind, SCHEMAS, type SpecDocument } from './document.js';
import { formatPath, type SpecIssue } from './errors.js';
import { reviewHash } from './review.js';

export type ParseResult =
  | { ok: true; document: SpecDocument; issues: [] }
  | { ok: false; issues: SpecIssue[] };

/**
 * Parses one YAML spec file and validates it against the schema named by its `kind`.
 * Every issue carries the file, line, column and field it refers to.
 */
export function parseSpec(text: string, file: string): ParseResult {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false, uniqueKeys: true });

  if (doc.errors.length > 0) {
    return {
      ok: false,
      issues: doc.errors.map((err) => {
        const pos = lineCounter.linePos(err.pos[0]);
        return { file, line: pos.line, column: pos.col, field: '', message: err.message };
      }),
    };
  }

  const locate = (path: ReadonlyArray<PropertyKey>): { line: number; column: number } => {
    // Walk up the path until a node with a known position is found.
    for (let n = path.length; n >= 0; n--) {
      const keys = path.slice(0, n) as Array<string | number>;
      const node = n === 0 ? doc.contents : doc.getIn(keys, true);
      if (isNode(node) && node.range) {
        const pos = lineCounter.linePos(node.range[0]);
        return { line: pos.line, column: pos.col };
      }
    }
    return { line: 1, column: 1 };
  };

  const data: unknown = doc.toJS();
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return {
      ok: false,
      issues: [{ file, line: 1, column: 1, field: '', message: 'expected a YAML mapping' }],
    };
  }

  const kind = (data as Record<string, unknown>).kind;
  if (typeof kind !== 'string' || !(DOCUMENT_KINDS as string[]).includes(kind)) {
    const { line, column } = locate(['kind']);
    return {
      ok: false,
      issues: [
        {
          file,
          line,
          column,
          field: 'kind',
          message:
            kind === undefined
              ? `is missing; expected one of ${DOCUMENT_KINDS.join(', ')}`
              : `unknown kind ${JSON.stringify(kind)}; expected one of ${DOCUMENT_KINDS.join(', ')}`,
        },
      ],
    };
  }

  const schema = SCHEMAS[kind as DocumentKind] as z.ZodType;
  const result = schema.safeParse(data);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => {
        // For unknown keys, point at the offending key itself.
        const path =
          issue.code === 'unrecognized_keys' && issue.keys[0]
            ? [...issue.path, issue.keys[0]]
            : issue.path;
        const { line, column } = locate(path);
        return { file, line, column, field: formatPath(path), message: describe(issue) };
      }),
    };
  }

  return {
    ok: true,
    document: { kind, file, value: result.data, hash: reviewHash(data) } as SpecDocument,
    issues: [],
  };
}

function describe(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'unrecognized_keys':
      return `unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.map((k) => `"${k}"`).join(', ')}`;
    case 'invalid_value':
      return `must be one of ${issue.values.map((v) => JSON.stringify(v)).join(', ')}`;
    case 'invalid_union':
      if ('discriminator' in issue && issue.discriminator) {
        return `invalid "${issue.discriminator}" value`;
      }
      return issue.message;
    default:
      return issue.message;
  }
}
