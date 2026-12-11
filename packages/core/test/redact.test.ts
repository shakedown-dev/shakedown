import { describe, expect, it } from 'vitest';
import { collectSecrets, REDACTED, redact } from '../src/index.js';

describe('redaction', () => {
  it('collects values under secret-looking keys and redacts them', () => {
    const secrets = collectSecrets({
      users: { cashier: { username: 'cashier1', password: 'demo-cashier' } },
      apiKey: 'k-123',
    });
    expect([...secrets].sort()).toEqual(['demo-cashier', 'k-123']);
    expect(redact('login cashier1 / demo-cashier', secrets)).toBe(`login cashier1 / ${REDACTED}`);
  });
});
