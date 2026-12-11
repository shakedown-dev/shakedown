import { describe, expect, it } from 'vitest';
import { classifyHost, hostAndParents, matchesAllowedHost } from '../src/index.js';

describe('classifyHost', () => {
  it.each([
    ['localhost', 'loopback'],
    ['app.localhost', 'loopback'],
    ['127.0.0.1', 'loopback'],
    ['127.10.0.3', 'loopback'],
    ['::1', 'loopback'],
    ['[::1]', 'loopback'],
    ['10.0.0.5', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.20', 'private'],
    ['169.254.1.1', 'private'],
    ['fd12:3456::1', 'private'],
    ['fe80::1', 'private'],
    ['::ffff:192.168.0.1', 'private'],
    ['staging.local', 'local-domain'],
    ['erp.corp.internal', 'local-domain'],
    ['172.32.0.1', 'public'],
    ['8.8.8.8', 'public'],
    ['example.com', 'public'],
    ['localhost.example.com', 'public'],
    ['internal.example.com', 'public'],
  ])('%s is %s', (host, cls) => {
    expect(classifyHost(host)).toBe(cls);
  });
});

describe('allowedHosts', () => {
  it('matches exact hosts and wildcard subdomains, case-insensitively', () => {
    expect(matchesAllowedHost('Staging.Example.com', ['staging.example.com'])).toBe(true);
    expect(matchesAllowedHost('a.preview.example.com', ['*.preview.example.com'])).toBe(true);
    expect(matchesAllowedHost('preview.example.com', ['*.preview.example.com'])).toBe(false);
    expect(matchesAllowedHost('evil-example.com', ['*.example.com'])).toBe(false);
  });
});

describe('hostAndParents', () => {
  it('walks up while two labels remain, never to the TLD', () => {
    expect(hostAndParents('a.b.example.com')).toEqual([
      'a.b.example.com',
      'b.example.com',
      'example.com',
    ]);
    expect(hostAndParents('example.com')).toEqual(['example.com']);
  });
});
