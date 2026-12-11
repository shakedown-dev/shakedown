import { describe, expect, it, vi } from 'vitest';
import { RunEventBus } from '../src/index.js';

const payload = {
  runId: 'r1',
  shift: 'cashier',
  stepId: 'a',
  index: 0,
  status: 'passed' as const,
  evidence: ['x.png'],
};

describe('RunEventBus', () => {
  it('delivers typed events to subscribers and supports unsubscribe', () => {
    const bus = new RunEventBus();
    const seen: string[] = [];
    const off = bus.source.on('step:result', (e) => seen.push(e.stepId));
    bus.emit('step:result', payload);
    off();
    bus.emit('step:result', payload);
    expect(seen).toEqual(['a']);
  });

  it('gives listeners a frozen copy, so they cannot change what the Runner holds', () => {
    const bus = new RunEventBus();
    const original = structuredClone(payload);
    bus.on('step:result', (e) => {
      expect(Object.isFrozen(e)).toBe(true);
      expect(() => {
        (e as { status: string }).status = 'failed';
      }).toThrow();
      expect(() => (e.evidence as string[]).push('y')).toThrow();
    });
    bus.emit('step:result', original);
    expect(original).toEqual(payload);
  });

  it('isolates a throwing listener', () => {
    const onListenerError = vi.fn();
    const bus = new RunEventBus({ onListenerError });
    const later = vi.fn();
    bus.on('step:start', () => {
      throw new Error('boom');
    });
    bus.on('step:start', later);
    expect(() =>
      bus.emit('step:start', { runId: 'r', shift: 's', stepId: 'a', index: 0, action: 'goto' }),
    ).not.toThrow();
    expect(later).toHaveBeenCalledOnce();
    expect(onListenerError).toHaveBeenCalledOnce();
  });

  it('the source view has no emit', () => {
    expect('emit' in new RunEventBus().source).toBe(false);
  });
});
