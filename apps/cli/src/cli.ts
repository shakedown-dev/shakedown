import { resolve } from 'node:path';
import { CORE_VERSION, demoFromEnv, demoScrubber, gitUser } from '@shakedown-dev/core';
import { type ApprovalChangesRecord, runJson, toAgentReport } from '@shakedown-dev/report';
import { errorLines, runCommand as runnerCommand } from '@shakedown-dev/runner';
import { PRODUCT, resolveRunMode } from '@shakedown-dev/spec';
import { Command, CommanderError, Option } from 'commander';
import { affectedRun } from './commands/affected.js';
import { ciApprovalChanges } from './commands/approvals.js';
import { baselinesRebuild } from './commands/baselines.js';
import { build, triageCommand } from './commands/build.js';
import { DEFAULT_EXPORT_DIR, exportCommand } from './commands/export.js';
import { healBriefs } from './commands/heal-brief.js';
import { home } from './commands/home.js';
import { init } from './commands/init.js';
import { recordCommand, replayCommand } from './commands/record.js';
import { approveCommand, confirmCommand, rejectCommand } from './commands/review.js';
import { withApp } from './commands/start-app.js';
import { report } from './commands/stubs.js';
import { validate } from './commands/validate.js';
import { type Io, processIo } from './io.js';
import { detectTerm, FLAGS, LiveRegion, paint as paintLine, type Term } from './term.js';

export interface RunOptions {
  live?: boolean;
  open?: boolean;
  events?: import('@shakedown-dev/core').RunEventBus;
  frames?: boolean;
  screenshots?: 'all' | 'issues' | 'none';
  evidence?: 'full' | 'failures' | 'none';
  mode?: 'draft' | 'ci' | 'signoff';
  allowUnapproved: boolean;
  verify?: number;
  headed: boolean;
  out?: string;
  baseUrl?: string;
  approvalChanges?: ApprovalChangesRecord;
  bisect?: boolean;
  clips?: boolean;
  selection?: import('@shakedown-dev/report').SelectionRecord;
  pace?: number;
  onResult?: (
    run: import('@shakedown-dev/report').RunResult,
    runDir: string,
    exitCode: number,
  ) => void;
}

/** Pluggable `run` so the CLI stays thin; the runner wires in here. */
export type RunCommand = (
  dir: string,
  scripts: string[],
  options: RunOptions,
  io: Io,
) => Promise<number>;

export function createProgram(rawIo: Io = processIo, runCommand: RunCommand = runnerCommand) {
  let exitCode = 0;
  // Demo mode (D60): every line the CLI prints goes through the scrubber.
  let scrub: ((line: string) => string) | undefined;
  // The terminal (D64): color, symbols and progress only for a real terminal, never for tests
  // or pipes; --json leaves stdout to one JSON object.
  let term: Term | undefined;
  let region: LiveRegion | undefined;
  let quietOut = false;
  const show = (l: string) => {
    const t = scrub ? scrub(l) : l;
    return term ? paintLine(t, term) : t;
  };
  const io: Io = {
    cwd: rawIo.cwd,
    out: (l) => {
      region?.clear();
      if (!quietOut) rawIo.out(show(l));
    },
    err: (l) => {
      region?.clear();
      rawIo.err(show(l));
    },
  };
  const program = new Command()
    .name(PRODUCT.bin)
    .description('Runs a realistic day of real users on your app, the same way every time.')
    .version(CORE_VERSION)
    .enablePositionalOptions()
    .addHelpText(
      'after',
      '\nAnywhere on the line: --verbose (evidence paths, traces, every crowd member), --no-color (also NO_COLOR), --ascii (no symbols), --json (run: one JSON object on stdout), --demo (recording-safe output).',
    )
    .exitOverride()
    .configureOutput({
      writeOut: (s) => io.out(s.replace(/\n$/, '')),
      writeErr: (s) => io.err(s.replace(/\n$/, '')),
    });

  // The bare command: run what exists (no AI), or explain how to create it.
  program
    .option('--dir <dir>', `folder with ${PRODUCT.name} files (no command given)`, PRODUCT.specDir)
    .addOption(
      new Option('--mode <mode>', 'review gate for the run (no command given)').choices([
        'draft',
        'ci',
        'signoff',
      ]),
    )
    .action(async (options: { dir: string; mode?: 'draft' | 'ci' | 'signoff' }) => {
      exitCode = await home(
        { dir: options.dir, ...(options.mode ? { mode: options.mode } : {}) },
        io,
      );
    });

  program
    .command('build')
    .description('built-in mode: discover, plan and compile with your Anthropic API key, then run')
    .option('--model <id>', 'Claude model id (default claude-opus-5-5)')
    .option('--max-turns <n>', 'safety cap on model turns', (v) => Number.parseInt(v, 10))
    .action(async (options: { model?: string; maxTurns?: number }) => {
      exitCode = await build(options, io);
    });

  program
    .command('triage')
    .description(
      "built-in mode: explain the latest Run's Findings with your Anthropic API key (advisory, never changes pass/fail)",
    )
    .option('--model <id>', 'Claude model id (default claude-opus-5-5)')
    .option('--max-turns <n>', 'safety cap on model turns', (v) => Number.parseInt(v, 10))
    .action(async (options: { model?: string; maxTurns?: number }) => {
      exitCode = await triageCommand(options, io);
    });

  program
    .command('heal')
    .description(
      'built-in mode: heal Scripts whose elements moved or were renamed (latest Run), with your Anthropic API key; patches are drafts that need approval',
    )
    .option('--model <id>', 'Claude model id (default claude-opus-5-5)')
    .option('--max-turns <n>', 'safety cap on model turns', (v) => Number.parseInt(v, 10))
    .option('--brief', 'print the healing brief for each drifted Script (no model, no key)', false)
    .option('--dir <dir>', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .action(async (options: { model?: string; maxTurns?: number; brief: boolean; dir: string }) => {
      const { brief, dir, ...rest } = options;
      exitCode = brief
        ? await healBriefs(dir, io)
        : await triageCommand({ ...rest, task: 'heal' }, io);
    });

  program
    .command('init')
    .description(`set up ${PRODUCT.name} in this repo, and offer a CODEOWNERS entry for its folder`)
    .option('--codeowners <owners>', 'add a CODEOWNERS line for the spec folder (e.g. @org/qa)')
    .option('--dir <dir>', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .action(async (options: { codeowners?: string; dir: string }) => {
      exitCode = await init(options, io);
    });

  program
    .command('validate')
    .description('check every Role, Day, Script and Invariant file in a folder')
    .argument('[dir]', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .option(
      '--fix-citations',
      'move line hints to where the cited text is now, and anchor line-only citations to their text',
      false,
    )
    .action(async (dir: string, options: { fixCitations: boolean }) => {
      exitCode = await validate(dir, io, options);
    });

  // Human review (D39, D40). Recorded with the git user; no MCP tool can do these.
  const specDirOption = () =>
    new Option('--dir <dir>', `folder with ${PRODUCT.name} files`).default(PRODUCT.specDir);
  program
    .command('approve')
    .description('approve Days or Scripts as they are now (records your git user)')
    .argument('<ids...>', 'Day or Script ids (prefix day: or script: if one id names both)')
    .addOption(specDirOption())
    .action(async (ids: string[], options: { dir: string }) => {
      exitCode = await approveCommand(ids, options, io);
    });
  program
    .command('reject')
    .description('reject Days or Scripts so they never run (records your git user)')
    .argument('<ids...>', 'Day or Script ids')
    .addOption(specDirOption())
    .option('--reason <text>', 'why, for whoever reads the file next')
    .action(async (ids: string[], options: { dir: string; reason?: string }) => {
      exitCode = await rejectCommand(ids, options, io);
    });
  program
    .command('confirm')
    .description(
      'confirm expected values in a Day (or an invariant: invariant:<id>) that cite no source, so a failure is a Finding',
    )
    .argument('<day>', 'Day id, or invariant:<id>')
    .argument('[expectations...]', 'expectation ids (default: every unconfirmed one)')
    .addOption(specDirOption())
    .action(async (day: string, ids: string[], options: { dir: string }) => {
      exitCode = await confirmCommand(day, ids, options, io);
    });

  program
    .command('run')
    .description('run approved Scripts against your app')
    .argument('[dir]', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .argument('[scripts...]', 'Script ids to run (default: all)')
    .addOption(
      new Option('--screenshots <policy>', 'when to take screenshots').choices([
        'all',
        'issues',
        'none',
      ]),
    )
    .addOption(
      new Option('--evidence <policy>', 'which steps keep traces, DOM and logs').choices([
        'full',
        'failures',
        'none',
      ]),
    )
    .addOption(
      new Option(
        '--mode <mode>',
        'review gate: draft runs unapproved files (default locally), ci (default when CI=true), signoff',
      ).choices(['draft', 'ci', 'signoff']),
    )
    .option(
      '--allow-unapproved',
      'ci mode: run Scripts that are not approved (recorded in the output)',
      false,
    )
    .option('--verify <n>', 'rerun N times and fail if any step result differs', (v) => {
      const n = Number.parseInt(v, 10);
      if (!Number.isInteger(n) || n < 2)
        throw new CommanderError(2, 'cli.verify', '--verify needs a whole number of 2 or more');
      return n;
    })
    .option('--headed', 'show the browser', false)
    .option(
      '--base-url <url>',
      `override baseUrl from ${PRODUCT.configFile} (the target check still applies)`,
    )
    .option('--out <dir>', `where to write Run output (default: ${PRODUCT.stateDir}/runs)`)
    .option(
      '--affected',
      'run only the Days and Scripts the current change can affect (git diff), and say why',
      false,
    )
    .option(
      '--base <ref>',
      'with --affected: compare against this ref (default HEAD); in ci mode: list approval changes since it (default: the PR base, origin/main)',
    )
    .option('--live', "watch it in Studio's multi-window live view (same result as without)", false)
    .option('--open', 'with --live: open the live view in your browser', false)
    .option(
      '--clips',
      'keep a GIF of the last seconds of each failed Shift (default in ci and signoff modes)',
    )
    .option('--no-clips', 'no failure clips')
    .option(
      '--pace <ms>',
      'demo pacing: wait this long after each step (visual only; never changes a result)',
      (v) => Number.parseInt(v, 10),
    )
    .option(
      '--start-app',
      `when nothing answers at baseUrl, start the app with app.start from ${PRODUCT.configFile} and stop it afterwards`,
      false,
    )
    .option(
      '--bisect',
      'when a business rule breaks in a multi-user Day: replay it to find the exact step that broke it',
      false,
    )
    .action(
      async (
        dir: string,
        scripts: string[],
        options: RunOptions & { affected: boolean; base?: string; startApp: boolean },
      ) => {
        const { affected, base, live, open, startApp, ...opts } = options;
        const json = term?.json ?? false;
        let printed = false;
        if (json) {
          quietOut = true;
          opts.onResult = (run, runDir, code) => {
            printed = true;
            const text = JSON.stringify(runJson(run, toAgentReport(run).issues, runDir, code));
            rawIo.out(scrub ? scrub(text) : text);
          };
        }
        // Progress (D64): a live region on a terminal; one line per finished Day elsewhere.
        if (!json && (term?.tty || rawIo === processIo)) {
          const { RunEventBus } = await import('@shakedown-dev/core');
          const bus = opts.events ?? new RunEventBus();
          opts.events = bus;
          if (term?.tty) {
            const { attachLive } = await import('@shakedown-dev/live');
            const r = new LiveRegion((s) => process.stderr.write(s), term);
            const session = attachLive(bus.source, { frames: false });
            session.onChange((st) => r.update(st));
            bus.source.on('run:start', () => {
              region = r;
              r.start();
            });
            bus.source.on('run:end', () => {
              r.stop();
              region = undefined;
            });
          } else {
            bus.source.on('world:end', (p) => io.err(`${'›'} ${p.world} finished`));
          }
        }
        const go = async (): Promise<number> => {
          // CI lists every approval change in the PR in its own section (D47).
          const ci = resolveRunMode(opts.mode) !== 'draft';
          const approvals = ci ? await ciApprovalChanges(dir, base, io) : undefined;
          const rest: RunOptions = approvals ? { ...opts, approvalChanges: approvals } : opts;
          // --live (D53): Studio watches the Run's read-only events; the Run is the same.
          const studio = live ? await startLive(rest, open ?? false, io) : undefined;
          try {
            if (!affected) return await runCommand(dir, scripts, rest, io);
            const picked = await affectedRun(dir, base, io);
            if (picked === undefined) return 2;
            if (picked.scripts.length === 0) return 0;
            return await runCommand(
              dir,
              picked.scripts,
              { ...rest, selection: picked.selection },
              io,
            );
          } finally {
            if (studio) {
              io.out(`Studio stays open at ${studio.url}/live (Ctrl+C to stop).`);
              await new Promise<void>((r) => process.once('SIGINT', () => r()));
              await studio.close();
            }
          }
        };
        exitCode = startApp ? await withApp(dir, io, go) : await go();
        if (json && !printed) rawIo.out(JSON.stringify({ status: 'error', exitCode }));
      },
    );

  program
    .command('record')
    .description('record yourself using the app as one Role: steps, marked checks, observed values')
    .requiredOption('--role <role>', 'the Role you act as')
    .option('--app <url>', 'where to start (default: baseUrl; the target check applies)')
    .option('--id <id>', 'recording id (default: <role>-<n>)')
    .option('--title <text>', 'what this recording shows')
    .option('--dir <dir>', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .option('--force', 'replace a recording with the same id', false)
    .action(
      async (options: {
        role: string;
        app?: string;
        id?: string;
        title?: string;
        dir: string;
        force: boolean;
      }) => {
        exitCode = await recordCommand(options, io);
      },
    );
  const recording = program.command('recording').description('use a recording');
  recording
    .command('replay')
    .description('turn a recording into a Day and a Script (drafts) and verify them 10 times')
    .argument('<id>', 'recording id')
    .option('--dir <dir>', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .option('--force', 'replace an existing Day or Script with the same id', false)
    .option(
      '--verify <n>',
      'runs to compare (0 to skip; needs the app running)',
      (v) => Number.parseInt(v, 10),
      10,
    )
    .action(async (id: string, options: { dir: string; force: boolean; verify: number }) => {
      exitCode = await replayCommand(id, options, io);
    });

  const baselines = program
    .command('baselines')
    .description('UI baselines that let healing tell a renamed element from a missing one');
  baselines
    .command('rebuild')
    .description(
      'rebuild them from another commit (runs its app and Scripts in a temporary worktree)',
    )
    .requiredOption('--from <ref>', 'commit or ref, e.g. origin/main (the last green run there)')
    .option('--dir <dir>', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .option(
      '--prepare <command>',
      'run in the checked-out commit before starting the app, e.g. "npm ci"',
    )
    .option('--out <dir>', `where to write them (default: ${PRODUCT.stateDir}/baselines)`)
    .action(async (options: { from: string; dir: string; prepare?: string; out?: string }) => {
      exitCode = await baselinesRebuild(options, io);
    });

  program
    .command('export')
    .description('export single-role Scripts as plain Playwright tests')
    .argument('[dir]', `folder with ${PRODUCT.name} files`, PRODUCT.specDir)
    .argument('[scripts...]', 'Script ids to export (default: all that are not rejected)')
    .option('--playwright', 'write .spec.ts files that run with npx playwright test', false)
    .option('--out <dir>', 'where to write the files', DEFAULT_EXPORT_DIR)
    .action(
      async (dir: string, scripts: string[], options: { playwright: boolean; out: string }) => {
        exitCode = await exportCommand(dir, scripts, options, io);
      },
    );

  program
    .command('mcp')
    .description(
      `serve ${PRODUCT.name} to your coding agent over MCP (stdio); the agent does the reasoning`,
    )
    .option('--repo <dir>', 'the app repository (default: current folder)')
    .action(async (options: { repo?: string }) => {
      const { startStdioServer } = await import('@shakedown-dev/mcp');
      await startStdioServer({ repoRoot: resolve(io.cwd, options.repo ?? '.') });
      exitCode = 0;
    });

  program
    .command('studio')
    .description('open the local report and live view (http://127.0.0.1:4400)')
    .option('--port <n>', 'port (default 4400)', (v) => Number.parseInt(v, 10))
    .option('--open', 'open it in your browser (with --demo: a clean 1920x1080 app window)', false)
    .option('--pace <ms>', 'demo pacing for Runs started from Studio (visual only)', (v) =>
      Number.parseInt(v, 10),
    )
    .addOption(new Option('--theme <theme>', 'one theme for every page').choices(['light', 'dark']))
    .action(
      async (options: {
        port?: number;
        open: boolean;
        pace?: number;
        theme?: 'light' | 'dark';
      }) => {
        const { startStudio } = await import('@shakedown-dev/studio');
        const studio = await startStudio({
          repoRoot: io.cwd,
          port: options.port ?? 4400,
          ...(options.pace ? { pace: options.pace } : {}),
          ...(options.theme ? { theme: options.theme } : {}),
        });
        io.out(`${PRODUCT.studioTitle}: ${studio.url}  (Ctrl+C to stop)`);
        const close = options.open ? await openStudio(studio.url) : undefined;
        await new Promise<void>((resolve) =>
          process.once('SIGINT', () => void studio.close().then(resolve)),
        );
        await close?.();
        exitCode = 0;
      },
    );

  program
    .command('report')
    .description('build a report from a Run (not implemented yet)')
    .action(() => {
      exitCode = report(io);
    });

  return {
    program,
    async run(argv: string[]): Promise<number> {
      // --demo anywhere on the line, or <PREFIX>_DEMO=1: recording-safe output (D60).
      // --verbose and --no-color work anywhere on the line, for every command.
      if (argv.includes('--verbose')) io.verbose = true;
      if (rawIo === processIo) {
        term = detectTerm(argv);
        io.columns = term.width;
      }
      argv = argv.filter((a) => !(FLAGS as readonly string[]).includes(a));
      if (argv.includes('--demo') || demoFromEnv()) {
        argv = argv.filter((a) => a !== '--demo');
        process.env[`${PRODUCT.envPrefix}DEMO`] = '1';
        let names: string[] = [];
        try {
          names = [gitUser(rawIo.cwd).replace(/\s*<.*$/, '')];
        } catch {
          // no git user: nothing more to hide
        }
        scrub = demoScrubber({ repoRoot: rawIo.cwd, names });
      }
      try {
        await program.parseAsync(argv, { from: 'user' });
        return exitCode;
      } catch (error) {
        if (error instanceof CommanderError) {
          if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version')
            return 0;
          if (error.code === 'cli.verify') io.err(error.message);
          return error.exitCode || 2;
        }
        // Not the user's mistake and not the app's (D64): say so, and keep the stack for --verbose.
        region?.stop();
        const e = error as Error;
        for (const line of errorLines({
          what: `Something went wrong inside ${PRODUCT.name}: ${e?.message ?? String(error)}`,
          why: io.verbose
            ? (e?.stack ?? '')
            : 'This is a bug, not a problem with your app or your files.',
          fix: [
            ['See the details', `${PRODUCT.bin} ${argv.join(' ')} --verbose`],
            ['Report it', `${PRODUCT.projectUrl}/issues`],
          ],
        }))
          io.err(line);
        return 4;
      }
    },
  };
}

/**
 * Opens Studio: in demo mode a clean Chromium app window at 1920x1080 (D60), otherwise the
 * default browser.
 */
async function openStudio(url: string): Promise<(() => Promise<void>) | undefined> {
  if (demoFromEnv()) {
    const { openAppWindow } = await import('@shakedown-dev/drivers');
    return openAppWindow(url);
  }
  const { spawn } = await import('node:child_process');
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).unref();
  return undefined;
}

/** Starts Studio for `run --live`, wires the Run's events to it, and waits for a watcher. */
async function startLive(options: RunOptions, open: boolean, io: Io) {
  const { startStudio } = await import('@shakedown-dev/studio');
  const { RunEventBus } = await import('@shakedown-dev/core');
  const studio = await startStudio({ repoRoot: io.cwd, port: 4400 });
  const bus = options.events ?? new RunEventBus();
  studio.watch(bus.source);
  options.events = bus;
  options.frames = true;
  const target = `${studio.url}/live`;
  io.out(`Live view: ${target}`);
  const closeWindow = open ? await openStudio(target) : undefined;
  io.out('Waiting up to 20 s for the live view to open...');
  await studio.waitForWatcher(20_000);
  return {
    url: studio.url,
    close: async () => {
      await closeWindow?.();
      await studio.close();
    },
  };
}
