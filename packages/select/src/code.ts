/**
 * Just enough code reading to follow a change to the routes that use it, for any language with
 * braces or Python-style indentation. No parser: declarations by pattern, blocks by brace
 * balance or indentation, uses by whole-word search. When this can't tell, the caller includes
 * more rather than less.
 */

export const CODE_FILE = /\.(m|c)?[jt]sx?$|\.(py|rb|go|php|java|kt|cs|rs|vue|svelte|astro)$/i;
export const STYLE_OR_MARKUP = /\.(css|scss|sass|less|html?|hbs|ejs|njk|pug|liquid|erb)$/i;

const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'function',
  'else',
  'do',
  'try',
  'new',
  'typeof',
  'await',
  'async',
  'constructor',
  'super',
  'with',
  'elif',
  'except',
  'def',
  'class',
]);

const DECLS: RegExp[] = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)?\s*(?::\s*[^={]+)?\{\s*$/,
];

export function declaredName(line: string): string | undefined {
  for (const re of DECLS) {
    const m = re.exec(line);
    const name = m?.[1];
    if (name && !KEYWORDS.has(name)) return name;
  }
  return undefined;
}

/** The last line of the block that starts at `start` (1-based), by braces or indentation. */
export function blockEnd(lines: string[], start: number): number {
  const first = lines[start - 1] ?? '';
  if (/:\s*(#.*)?$/.test(first) && !/[{}]/.test(first)) {
    // Python-style: until a non-empty line indented no deeper than the declaration.
    const indent = /^\s*/.exec(first)?.[0].length ?? 0;
    let i = start;
    for (; i < lines.length; i++) {
      const l = lines[i] as string;
      if (l.trim() && (/^\s*/.exec(l)?.[0].length ?? 0) <= indent) break;
    }
    return i;
  }
  let depth = 0;
  let opened = false;
  for (let i = start - 1; i < lines.length; i++) {
    const l = (lines[i] as string).replace(/\/\/.*$/, '');
    for (const ch of l) {
      if (ch === '{' || ch === '(' || ch === '[') {
        depth++;
        opened = true;
      } else if (ch === '}' || ch === ')' || ch === ']') depth--;
    }
    if (opened && depth <= 0) return i + 1;
    // A one-line declaration without a block (e.g. `export const X = 5;`).
    if (!opened && /;\s*$/.test(l)) return i + 1;
  }
  return lines.length;
}

export interface CodeSymbol {
  name: string;
  start: number;
  end: number;
}

const indentOf = (l: string) => /^\s*/.exec(l)?.[0].length ?? 0;
const LOCAL_VAR = /^\s*(?:const|let|var)\s/;

/**
 * Named declarations with their line ranges: functions, classes and their methods, and
 * top-level constants. Local variables are not symbols: following them would lead nowhere useful.
 */
export function symbols(text: string): CodeSymbol[] {
  const lines = text.split('\n');
  const out: CodeSymbol[] = [];
  lines.forEach((l, i) => {
    const name = declaredName(l);
    if (!name) return;
    if (LOCAL_VAR.test(l) && indentOf(l) > 0) return;
    out.push({ name, start: i + 1, end: blockEnd(lines, i + 1) });
  });
  // Class members whose signature spans several lines (`addToCart(\n  a,\n  b,\n) {`).
  for (const cls of out.filter((s) => /\bclass\s/.test(lines[s.start - 1] ?? ''))) {
    const body = lines.slice(cls.start, cls.end - 1);
    const member = body.find((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l));
    if (!member) continue;
    const depth = indentOf(member);
    body.forEach((l, j) => {
      const line = cls.start + 1 + j;
      if (indentOf(l) !== depth || out.some((s) => s.start === line)) return;
      const m =
        /^\s*(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*[<(]/.exec(
          l,
        );
      if (m?.[1] && !KEYWORDS.has(m[1]))
        out.push({ name: m[1], start: line, end: blockEnd(lines, line) });
    });
  }
  return out;
}

/** The innermost declaration around a line, if any. */
export function enclosing(syms: CodeSymbol[], line: number): CodeSymbol | undefined {
  let best: CodeSymbol | undefined;
  for (const s of syms) {
    if (line < s.start || line > s.end) continue;
    if (!best || s.end - s.start < best.end - best.start) best = s;
  }
  return best;
}

/** Comment lines and multi-line import lists: they mention names without using them. */
export function nonCodeLines(text: string): Set<number> {
  const out = new Set<number>();
  let inBlock = false;
  let inImport = false;
  text.split('\n').forEach((l, i) => {
    const n = i + 1;
    const s = l.trim();
    if (inBlock) {
      out.add(n);
      if (s.includes('*/')) inBlock = false;
      return;
    }
    if (s.startsWith('/*')) {
      out.add(n);
      inBlock = !s.includes('*/');
      return;
    }
    if (/^(\/\/|#(?!!)|\*)/.test(s)) out.add(n);
    // A one-line import or re-export only names things; their uses are what run.
    if (
      /^(import\s.+\sfrom\s|import\s+['"]|export\s+(\*|\{[^}]*\})\s+from\s|from\s+\S+\s+import\s)/.test(
        s,
      )
    )
      out.add(n);
    if (inImport) {
      out.add(n);
      if (/\bfrom\s*['"]/.test(s) || /^\}\s*;?$/.test(s)) inImport = false;
      return;
    }
    if (/^(import|export)\s*(type\s*)?\{[^}]*$/.test(s)) {
      out.add(n);
      inImport = true;
    }
  });
  return out;
}

/** 1-based line numbers where `name` is used as a whole word (declarations excluded). */
export function usesOf(text: string, name: string): number[] {
  const skip = nonCodeLines(text);
  const re = new RegExp(
    `(^|[^\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])|\\.${name.replace(/\$/g, '\\$')}(?![\\w$])`,
  );
  const out: number[] = [];
  text.split('\n').forEach((l, i) => {
    // Import and re-export lines only name it; the code that calls it is what matters.
    if (/^\s*(import\b|export\s*\{|export\s+\*|from\s+\S+\s+import\b)|\brequire\(/.test(l)) return;
    if (skip.has(i + 1)) return;
    if (re.test(l) && declaredName(l) !== name) out.push(i + 1);
  });
  return out;
}

const RELATIVE_IMPORT =
  /(?:import|export)[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|^\s*from\s+\.(\w+)\s+import/gm;

export const stripExt = (p: string) => p.replace(/\.(m|c)?[jt]sx?$|\.py$/, '');

/** Repo-relative modules (without extension) a file imports relatively. */
export function importsOf(file: string, text: string): string[] {
  const dir = file.split('/').slice(0, -1);
  const out: string[] = [];
  for (const m of text.matchAll(RELATIVE_IMPORT)) {
    const spec = m[1] ?? m[2] ?? (m[3] ? `./${m[3]}` : undefined);
    if (!spec) continue;
    const parts = [...dir];
    for (const seg of spec.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg !== '.') parts.push(seg);
    }
    out.push(stripExt(parts.join('/')));
  }
  return out;
}
