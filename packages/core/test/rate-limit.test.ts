import { describe, expect, it } from 'vitest';
import { type Clock, HostRateLimiter } from '../src/index.js';

/** A fake clock: sleeping advances time instantly, so the test is exact and fast. */
function fakeClock(): Clock & { t: number } {
  const clock = {
    t: 0,
    now: () => clock.t,
    sleep: async (ms: number) => {
      clock.t += ms;
    },
  };
  return clock;
}

describe('HostRateLimiter', () => {
  it('allows a burst, then holds the rate per host', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter({ requestsPerSecond: 10, burst: 5 }, clock);
    const times: number[] = [];
    for (let i = 0; i < 25; i++) {
      await limiter.acquire('app.test');
      times.push(clock.t);
    }
    // First 5 immediate, then 20 more at 10/s = 2 seconds.
    expect(times.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(clock.t).toBeGreaterThanOrEqual(2000);
    expect(clock.t).toBeLessThanOrEqual(2100);
    // In any 1-second window after the burst, at most 10 requests.
    for (let i = 5; i + 10 < times.length; i++) {
      expect(times[i + 10]! - times[i]!).toBeGreaterThanOrEqual(1000 - 1);
    }
  });

  it('is shared across concurrent callers (Shifts) for the same host', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter({ requestsPerSecond: 5, burst: 1 }, clock);
    // Three "Shifts" each sending 4 requests at once.
    await Promise.all(
      [0, 1, 2].map(async () => {
        for (let i = 0; i < 4; i++) await limiter.acquire('shared.test');
      }),
    );
    // 12 requests, 1 free, 11 more at 5/s = 2.2 s.
    expect(clock.t).toBeGreaterThanOrEqual(2200);
  });

  it('keeps separate buckets per host', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter({ requestsPerSecond: 1, burst: 2 }, clock);
    await limiter.acquire('a.test');
    await limiter.acquire('a.test');
    await limiter.acquire('b.test');
    await limiter.acquire('b.test');
    expect(clock.t).toBe(0);
  });
});

describe('default limits by host (D54)', () => {
  it('gives your own app 50/s and public hosts 10/s', () => {
    const limiter = new HostRateLimiter();
    for (const host of [
      'localhost',
      '127.0.0.1',
      '192.168.1.20',
      '10.0.0.5',
      'app.local',
      'api.internal',
    ])
      expect(limiter.limitFor(host).requestsPerSecond).toBe(50);
    for (const host of ['example.com', '8.8.8.8', 'staging.myapp.io'])
      expect(limiter.limitFor(host).requestsPerSecond).toBe(10);
  });

  it('applies the project rateLimit to every host when set', () => {
    const limiter = new HostRateLimiter({ requestsPerSecond: 3, burst: 2 });
    expect(limiter.limitFor('localhost')).toEqual({ requestsPerSecond: 3, burst: 2 });
    expect(limiter.limitFor('example.com')).toEqual({ requestsPerSecond: 3, burst: 2 });
  });

  it('holds 50/s on loopback', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(undefined, clock);
    for (let i = 0; i < 70; i++) await limiter.acquire('127.0.0.1');
    // 20 burst, 50 more at 50/s = 1 s.
    expect(clock.t).toBeGreaterThanOrEqual(1000);
    expect(clock.t).toBeLessThanOrEqual(1050);
  });
});
