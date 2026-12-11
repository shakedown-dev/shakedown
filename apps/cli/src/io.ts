/** Output sinks, injectable so commands are easy to test. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
}

export const processIo: Io = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  cwd: process.cwd(),
};
