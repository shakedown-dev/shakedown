/** Output sinks, injectable so commands are easy to test. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
  /** --verbose: more detail (evidence paths, traces, every crowd member). */
  verbose?: boolean;
  /** Terminal width, when output is a terminal. */
  columns?: number;
}

export const processIo: Io = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  cwd: process.cwd(),
};
