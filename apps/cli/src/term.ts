import type { LiveState } from '@shakedown-dev/live';
import { TERMINAL } from '@shakedown-dev/spec';

/**
 * The terminal (D64): one place that knows whether output is a terminal, whether it may use
 * color and Unicode, how wide it is, and whether the user asked for JSON. Commands print plain
 * lines with the status symbol first; this module colors them, swaps in ASCII where the
 * terminal can't draw the symbols, and draws the live progress region on stderr.
 */
export interface Term {
  /** stdout and stderr are terminals (progress may redraw in place). */
  tty: boolean;
  color: boolean;
  unicode: boolean;
  width: number;
  /** --json: stdout carries one JSON object and nothing else. */
  json: boolean;
}

export const FLAGS = ['--verbose', '--no-color', '--ascii', '--json'] as const;

export function detectTerm(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  out: { isTTY?: boolean; columns?: number } = process.stdout,
  err: { isTTY?: boolean } = process.stderr,
  platform: string = process.platform,
): Term {
  const tty = Boolean(out.isTTY && err.isTTY) && env.TERM !== 'dumb' && !env.CI;
  const color =
    !argv.includes('--no-color') &&
    !('NO_COLOR' in env) &&
    (env.FORCE_COLOR ? env.FORCE_COLOR !== '0' : Boolean(out.isTTY) && env.TERM !== 'dumb');
  // Old Windows consoles and dumb terminals can't draw the symbols; Windows Terminal, VS Code
  // and every macOS and Linux terminal can.
  const oldConsole =
    platform === 'win32' &&
    !env.WT_SESSION &&
    !env.TERM_PROGRAM &&
    !env.TERM &&
    env.ConEmuANSI !== 'ON';
  const unicode = !argv.includes('--ascii') && env.TERM !== 'dumb' && !oldConsole;
  return {
    tty,
    color,
    unicode,
    width: Math.max(40, out.columns ?? 80),
    json: argv.includes('--json'),
  };
}

const GLYPHS: Array<[string, string]> = [
  ...(Object.keys(TERMINAL.symbols) as (keyof typeof TERMINAL.symbols)[])
    .filter((k) => k !== 'skip' && k !== 'look' && k !== 'warn')
    .map((k): [string, string] => [TERMINAL.symbols[k], TERMINAL.ascii[k]]),
  ...(Object.keys(TERMINAL.tree) as (keyof typeof TERMINAL.tree)[]).map((k): [string, string] => [
    TERMINAL.tree[k],
    TERMINAL.treeAscii[k],
  ]),
  ...TERMINAL.spinner.map((s): [string, string] => [s, '*']),
];

/** ASCII for terminals that can't draw the symbols. */
export function ascii(line: string): string {
  let out = line;
  for (const [u, a] of GLYPHS) out = out.replaceAll(u, a);
  return out.replace(/^(\s*)·(\s)/, `$1${TERMINAL.ascii.skip}$2`);
}

const BY_SYMBOL = new Map<string, string>(
  (Object.keys(TERMINAL.symbols) as (keyof typeof TERMINAL.symbols)[]).map((k) => [
    TERMINAL.symbols[k],
    TERMINAL.colors[k],
  ]),
);
const SGR = (code: string, t: string) => `\x1b[${code}m${t}\x1b[0m`;

/**
 * Colors a line by the status symbol it starts with, so every command looks the same without
 * each one knowing about color. "next:" hints show their command in the command color.
 */
export function colorLine(line: string): string {
  const next = /^(next:\s+)(\S.*?)(\s{2,}.*)?$/.exec(line);
  if (next)
    return `${SGR(TERMINAL.colors.dim, next[1] as string)}${SGR(TERMINAL.colors.cmd, next[2] as string)}${next[3] ? SGR(TERMINAL.colors.dim, next[3]) : ''}`;
  const m = /^(\s*)(\S)(\s)/.exec(line);
  const code = m ? BY_SYMBOL.get(m[2] as string) : undefined;
  if (!m || !code) {
    // Section headings ("Needs a look (2)", "Approval changes since ...:") in bold.
    return /^[A-Z][^:]{0,40}(\(\d+\)|:)/.test(line) ? `\x1b[1m${line}\x1b[22m` : line;
  }
  return `${m[1]}\x1b[${code}m${line.slice(m[1]?.length ?? 0)}\x1b[0m`;
}

/** The final look of a line for this terminal. */
export function paint(line: string, t: Pick<Term, 'color' | 'unicode'>): string {
  const l = t.unicode ? line : ascii(line);
  return t.color ? colorLine(l) : l;
}

/**
 * The live progress region (TTY only): a few lines on stderr redrawn in place, cleared before
 * anything else prints and when the Run ends. Never on stdout, never in CI or pipes.
 */
export class LiveRegion {
  private shown = 0;
  private frame = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private state: LiveState | undefined;
  private started = Date.now();

  constructor(
    private readonly write: (s: string) => void,
    private readonly t: Term,
  ) {}

  start(): void {
    this.started = Date.now();
    this.write('\x1b[?25l');
    this.timer = setInterval(() => this.draw(), 80);
    this.timer.unref?.();
  }

  update(state: LiveState): void {
    this.state = state;
  }

  /** Removes the region (before other output, and at the end). */
  clear(): void {
    if (this.shown) this.write(`\x1b[${this.shown}A\r\x1b[J`);
    this.shown = 0;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.clear();
    this.write('\x1b[?25h');
  }

  private draw(): void {
    if (!this.state || this.state.status === 'idle') return;
    this.frame++;
    const lines = progressLines(this.state, this.frame, (Date.now() - this.started) / 1000).map(
      (l) => paint(cut(this.t.unicode ? l : ascii(l), this.t.width - 1), this.t),
    );
    this.clear();
    this.write(`${lines.join('\n')}\n`);
    this.shown = lines.length;
  }
}

const cut = (s: string, n: number) =>
  [...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s;

/** The Run, the Day, each Role as a tree, and any broken rule: what the region shows. */
export function progressLines(s: LiveState, frame: number, seconds: number): string[] {
  const spin = TERMINAL.spinner[frame % TERMINAL.spinner.length] as string;
  const T = TERMINAL.tree;
  const S = TERMINAL.symbols;
  const total = s.world?.shifts ?? 0;
  const done =
    s.panels.filter((p) => p.status === 'passed' || p.status === 'failed' || p.status === 'stopped')
      .length + s.crowds.reduce((n, c) => n + c.finished, 0);
  const lines = [
    `${spin} ${(s.world?.day ?? s.world?.id ?? 'starting').padEnd(18)} t${String(s.tick).padEnd(6)}Shift ${done} of ${total}   ${seconds.toFixed(1)} s`,
  ];
  const rows: string[] = [];
  for (const p of s.panels) {
    const icon =
      p.status === 'passed'
        ? S.pass
        : p.status === 'failed' || p.status === 'stopped'
          ? S.fail
          : p.status === 'waiting'
            ? S.sync
            : spin;
    const what = p.waitingFor
      ? `waits for ${p.waitingFor}`
      : p.status === 'passed'
        ? `${p.steps} steps, done`
        : (p.step ?? '');
    rows.push(`${icon} ${p.role.padEnd(16)}${what}`);
  }
  for (const c of s.crowds) {
    const acting = Math.max(0, c.members - c.finished - c.waiting);
    const icon = c.finished === c.members ? (c.failed ? S.fail : S.pass) : spin;
    rows.push(
      `${icon} ${`${c.role} ${T.times}${c.members}`.padEnd(16)}${c.passed} done  ${acting} acting  ${c.waiting} waiting${c.failed ? `  ${c.failed} failed` : ''}`,
    );
  }
  rows.forEach((r, i) => {
    lines.push(`  ${i === rows.length - 1 ? T.last : T.mid} ${r}`);
  });
  const broke = new Map<string, string>();
  for (const i of s.invariants)
    if ((i.status === 'failed' || i.status === 'error') && !broke.has(i.id))
      broke.set(i.id, i.checkpoint);
  for (const [id, at] of broke) lines.push(`    ${S.fail} ${id} broke at ${at}`);
  return lines;
}
