import { describe, expect, it } from 'vitest';
import { ascii, colorLine, detectTerm, paint, progressLines } from '../src/term.js';

const tty = { isTTY: true, columns: 120 };

describe('the terminal (D64)', () => {
  it('colors a line by its status symbol and leaves the text alone', () => {
    expect(colorLine('✓ Passed: 5 Days')).toBe('\x1b[32m✓ Passed: 5 Days\x1b[0m');
    expect(colorLine('    ✗ F1 thread-likes-match')).toBe(
      '    \x1b[31m✗ F1 thread-likes-match\x1b[0m',
    );
    expect(colorLine('? Needs a look (1): ...')).toBe('\x1b[33m? Needs a look (1): ...\x1b[0m');
    expect(colorLine('        at end: x')).toBe('        at end: x');
    expect(colorLine('next: tool run x --bisect    why')).toContain('\x1b[36mtool run x --bisect');
  });

  it('respects NO_COLOR, --no-color and pipes, and FORCE_COLOR', () => {
    expect(detectTerm([], { NO_COLOR: '' }, tty, tty, 'linux').color).toBe(false);
    expect(detectTerm(['--no-color'], { FORCE_COLOR: '1' }, tty, tty, 'linux').color).toBe(false);
    expect(detectTerm([], { FORCE_COLOR: '1' }, {}, {}, 'linux').color).toBe(true);
    expect(detectTerm([], {}, {}, {}, 'linux').color).toBe(false);
  });

  it('draws progress only on a terminal, never in CI', () => {
    expect(detectTerm([], {}, tty, tty, 'linux').tty).toBe(true);
    expect(detectTerm([], { CI: 'true' }, tty, tty, 'linux').tty).toBe(false);
    expect(detectTerm([], {}, tty, {}, 'linux').tty).toBe(false);
    expect(detectTerm(['--json'], {}, tty, tty, 'linux').json).toBe(true);
  });

  it('falls back to ASCII where the symbols can not be drawn, and keeps the meaning', () => {
    expect(detectTerm([], {}, tty, tty, 'win32').unicode).toBe(false);
    expect(detectTerm([], { WT_SESSION: '1' }, tty, tty, 'win32').unicode).toBe(true);
    expect(detectTerm(['--ascii'], {}, tty, tty, 'darwin').unicode).toBe(false);
    expect(ascii('✓ Passed')).toBe('ok Passed');
    expect(ascii('    ✗ F1 rule')).toBe('    x F1 rule');
    expect(ascii('  ├ ⠹ moderator')).toBe('  |- * moderator');
    expect(paint('✗ Failed', { color: false, unicode: false })).toBe('x Failed');
  });

  it('shows the Run as a tree: each Role, the crowd, and a broken rule', () => {
    const lines = progressLines(
      {
        status: 'running',
        world: { id: 'like-wave', day: 'like-wave', shifts: 53 },
        tick: 112,
        panels: [
          { shift: 'page_admin/a', role: 'page_admin', script: 'a', status: 'passed', steps: 7 },
          {
            shift: 'creator/c',
            role: 'creator',
            script: 'c',
            status: 'waiting',
            steps: 3,
            waitingFor: 'reply-removed',
          },
        ],
        crowds: [
          {
            role: 'follower',
            script: 'f',
            members: 50,
            finished: 36,
            passed: 36,
            failed: 0,
            waiting: 3,
            actions: 90,
            errors: 0,
            perSecond: 12,
          },
        ],
        timeline: [],
        invariants: [
          {
            id: 'thread-likes-match',
            checkpoint: 'reply-removed',
            world: 'like-wave',
            status: 'failed',
            state: 'cited',
          },
        ],
        findings: [],
        needsLook: [],
      },
      2,
      12.4,
    );
    expect(lines[0]).toMatch(/^⠹ like-wave\s+t112\s+Shift 37 of 53\s+12\.4 s$/);
    expect(lines[1]).toBe('  ├ ✓ page_admin      7 steps, done');
    expect(lines[2]).toBe('  ├ ⇄ creator         waits for reply-removed');
    expect(lines[3]).toBe('  └ ⠹ follower ×50    36 done  11 acting  3 waiting');
    expect(lines[4]).toBe('    ✗ thread-likes-match broke at reply-removed');
  });
});

describe('the live region (D64)', () => {
  it('redraws in place on stderr, and clears itself and shows the cursor again at the end', async () => {
    const { LiveRegion } = await import('../src/term.js');
    const { vi } = await import('vitest');
    vi.useFakeTimers();
    const out: string[] = [];
    const r = new LiveRegion((s) => out.push(s), {
      tty: true,
      color: false,
      unicode: true,
      width: 80,
      json: false,
    });
    r.start();
    expect(out[0]).toBe('\x1b[?25l');
    r.update({
      status: 'running',
      world: { id: 'w', shifts: 1 },
      tick: 3,
      panels: [],
      crowds: [],
      timeline: [],
      invariants: [],
      findings: [],
      needsLook: [],
    });
    vi.advanceTimersByTime(80);
    expect(out[1]).toMatch(/^. w\s+t3/);
    vi.advanceTimersByTime(80);
    expect(out[2]).toBe('\x1b[1A\r\x1b[J');
    r.stop();
    expect(out.slice(-2)).toEqual(['\x1b[1A\r\x1b[J', '\x1b[?25h']);
    vi.useRealTimers();
  });
});
