import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import type { AppConfig } from '@shakedown-dev/spec';
import { userAgent } from '../guardrails/user-agent.js';

export interface AppStatus {
  running: boolean;
  command?: string;
  pid?: number;
  url?: string;
  /** The last lines the app printed, redacted by the caller before showing. */
  output: string[];
  exitCode?: number | null;
}

/**
 * Starts and stops the app under test for an agent session. Only runs a command from
 * shakedown.yaml (`app.start`) or one Shakedown detected itself; the caller checks that.
 */
export class AppProcess {
  #child: ChildProcess | undefined;
  #command: string | undefined;
  #url: string | undefined;
  #output: string[] = [];
  #exitCode: number | null | undefined;

  status(): AppStatus {
    return {
      running: Boolean(this.#child && this.#exitCode === undefined),
      ...(this.#command ? { command: this.#command } : {}),
      ...(this.#child?.pid ? { pid: this.#child.pid } : {}),
      ...(this.#url ? { url: this.#url } : {}),
      output: this.#output.slice(-20),
      ...(this.#exitCode !== undefined ? { exitCode: this.#exitCode } : {}),
    };
  }

  /** Is something already answering at `url`? Then there is nothing to start. */
  static async answers(url: string, timeoutMs = 2000): Promise<boolean> {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': userAgent() },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      return res.status < 500;
    } catch {
      return false;
    }
  }

  async start(repoRoot: string, app: AppConfig, baseUrl: string): Promise<AppStatus> {
    if (this.#child && this.#exitCode === undefined) return this.status();
    const url = new URL(app.readyPath, baseUrl).toString();
    this.#url = baseUrl;
    this.#command = app.start;
    this.#output = [];
    this.#exitCode = undefined;
    const child = spawn(app.start, {
      cwd: join(repoRoot, app.cwd),
      shell: true,
      env: { ...process.env, ...app.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    this.#child = child;
    const keep = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) this.#output.push(line.slice(0, 300));
      }
      if (this.#output.length > 200) this.#output.splice(0, this.#output.length - 200);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('exit', (code) => {
      this.#exitCode = code;
    });
    const deadline = Date.now() + app.readyTimeoutMs;
    while (Date.now() < deadline) {
      if (this.#exitCode !== undefined) break;
      if (await AppProcess.answers(url, 1500)) return this.status();
      await new Promise((r) => setTimeout(r, 500));
    }
    const status = this.status();
    if (status.running) await this.stop();
    throw new Error(
      this.#exitCode !== undefined
        ? `The app exited with code ${this.#exitCode} before answering at ${url}.`
        : `The app did not answer at ${url} within ${Math.round(app.readyTimeoutMs / 1000)}s.`,
    );
  }

  async stop(): Promise<void> {
    const child = this.#child;
    if (!child || this.#exitCode !== undefined || !child.pid) return;
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    if (process.platform === 'win32') {
      // Kill the whole tree: package-manager scripts start grandchildren.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
  }
}
