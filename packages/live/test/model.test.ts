import { RunEventBus } from '@shakedown-dev/core';
import { describe, expect, it } from 'vitest';
import { attachLive } from '../src/index.js';

describe('the live model', () => {
  it('builds Role panels, a crowd summary, a timeline and invariant states from events', () => {
    let t = 0;
    const bus = new RunEventBus();
    const live = attachLive(bus.source, { now: () => t });
    bus.emit('run:start', { runId: 'r1', scripts: [], startedAt: '' });
    bus.emit('world:start', {
      runId: 'r1',
      world: 'like-wave',
      day: 'like-wave',
      shifts: ['moderator/m', 'follower#1/f', 'follower#2/f'],
    });
    bus.emit('wait', { runId: 'r1', shift: 'moderator/m', signal: 'first-like' });
    bus.emit('wait', { runId: 'r1', shift: 'follower#1/f', signal: 'post-pinned' });
    let s = live.state();
    expect(s.panels).toEqual([
      expect.objectContaining({
        shift: 'moderator/m',
        status: 'waiting',
        waitingFor: 'first-like',
      }),
    ]);
    expect(s.crowds[0]).toMatchObject({ role: 'follower', members: 2, waiting: 1 });
    t = 1000;
    bus.emit('step:result', {
      runId: 'r1',
      shift: 'follower#1/f',
      stepId: 'like',
      index: 1,
      status: 'passed',
      tick: 5,
      evidence: [],
    });
    bus.emit('sync', { runId: 'r1', shift: 'follower#1/f', signal: 'first-like', tick: 6 });
    bus.emit('sync', { runId: 'r1', shift: 'follower#2/f', signal: 'first-like', tick: 9 });
    bus.emit('step:start', {
      runId: 'r1',
      shift: 'moderator/m',
      stepId: 'remove',
      index: 3,
      action: 'click',
      tick: 10,
    });
    bus.emit('frame', {
      runId: 'r1',
      shift: 'moderator/m',
      image: 'data:image/jpeg;base64,AA',
      width: 1,
      height: 1,
    });
    bus.emit('invariant', {
      runId: 'r1',
      world: 'like-wave',
      id: 'thread-likes-match',
      checkpoint: 'end',
      status: 'failed',
      state: 'cited',
      message: 'row 0',
    });
    bus.emit('finding', {
      runId: 'r1',
      finding: {
        id: 'x',
        kind: 'invariant',
        severity: 'data-corruption',
        title: 'Invariant broken',
        message: '',
        evidence: [],
      },
    });
    bus.emit('shift:end', { runId: 'r1', shift: 'follower#1/f', status: 'passed' });
    bus.emit('run:end', { runId: 'r1', status: 'failed', finishedAt: '' });
    s = live.state();
    expect(s.status).toBe('failed');
    expect(s.tick).toBe(10);
    expect(s.panels[0]).toMatchObject({
      step: 'remove',
      frame: 'data:image/jpeg;base64,AA',
      status: 'stopped',
    });
    expect(s.crowds[0]).toMatchObject({ actions: 1, finished: 1, passed: 1, waiting: 0 });
    // The crowd reaches a sync point once per member; the timeline shows it once.
    expect(s.timeline.map((e) => `${e.kind}:${e.label}`)).toEqual([
      'world:multi-user Day like-wave: 3 Shifts',
      'sync:first-like',
      'invariant:thread-likes-match @ end',
      'finding:Invariant broken',
    ]);
    expect(s.invariants[0]).toMatchObject({ status: 'failed', state: 'cited' });
  });

  it('only reads: it gets a source that cannot emit', () => {
    const bus = new RunEventBus();
    const live = attachLive(bus.source);
    expect('emit' in bus.source).toBe(false);
    void live.close();
  });
});
