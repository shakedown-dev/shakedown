import { TERMINAL } from '@shakedown-dev/spec';

/**
 * Terminal color (D61): a line is colored by the status symbol it starts with, so every
 * command looks the same without each one knowing about color. The 16 basic ANSI colors follow
 * the user's terminal theme, so lines read in light and dark terminals.
 */
const BY_SYMBOL = new Map<string, string>(
  (Object.keys(TERMINAL.symbols) as (keyof typeof TERMINAL.symbols)[]).map((k) => [
    TERMINAL.symbols[k],
    TERMINAL.colors[k],
  ]),
);

export function colorLine(line: string): string {
  const m = /^(\s*)(\S)(\s)/.exec(line);
  const code = m ? BY_SYMBOL.get(m[2] as string) : undefined;
  if (!m || !code) {
    // Section headings ("Findings (2)", "Business rules: ...") in bold.
    return /^[A-Z][^:]{0,40}(\(\d+\)|:)/.test(line) ? `\x1b[1m${line}\x1b[22m` : line;
  }
  return `${m[1]}\x1b[${code}m${line.slice(m[1]?.length ?? 0)}\x1b[0m`;
}

/** NO_COLOR (any value) and --no-color turn color off; so does output that isn't a terminal. */
export function wantsColor(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): boolean {
  if (argv.includes('--no-color') || 'NO_COLOR' in env) return false;
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout.isTTY);
}
