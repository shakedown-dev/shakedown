import { isIPv4, isIPv6 } from 'node:net';

export type HostClass = 'loopback' | 'private' | 'local-domain' | 'public';

function ipv4Parts(host: string): number[] {
  return host.split('.').map(Number);
}

/** Normalizes a host: lower-case, no brackets around IPv6, no trailing dot. */
export function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

/**
 * Classifies a host by its literal form only. A public name that happens to resolve to a
 * private address is still "public": deciding by DNS answers would open DNS-rebinding holes.
 */
export function classifyHost(rawHost: string): HostClass {
  const host = normalizeHost(rawHost);

  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';

  if (isIPv4(host)) {
    const [a = -1, b = -1] = ipv4Parts(host);
    if (a === 127) return 'loopback';
    if (a === 10) return 'private';
    if (a === 172 && b >= 16 && b <= 31) return 'private';
    if (a === 192 && b === 168) return 'private';
    if (a === 169 && b === 254) return 'private'; // link-local
    return 'public';
  }

  if (isIPv6(host)) {
    if (host === '::1') return 'loopback';
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return classifyHost(mapped[1]);
    const first = Number.parseInt(host.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return 'private'; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return 'private'; // fe80::/10 link-local
    return 'public';
  }

  if (host.endsWith('.local') || host.endsWith('.internal')) return 'local-domain';
  return 'public';
}

/** True if `host` matches an allowedHosts entry: exact, or "*.example.com" for subdomains. */
export function matchesAllowedHost(rawHost: string, allowedHosts: readonly string[]): boolean {
  const host = normalizeHost(rawHost);
  return allowedHosts.some((entry) => {
    const pattern = normalizeHost(entry);
    if (pattern.startsWith('*.')) return host.endsWith(pattern.slice(1));
    return host === pattern;
  });
}

/** The host itself, then each parent domain that still has at least two labels. */
export function hostAndParents(rawHost: string): string[] {
  const labels = normalizeHost(rawHost).split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}
