import { createHash } from 'node:crypto';
import { resolveTxt as dnsResolveTxt } from 'node:dns/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PRODUCT } from '@shakedown-dev/spec';
import { hostAndParents, normalizeHost } from './hosts.js';
import { userAgent } from './user-agent.js';

export const WELL_KNOWN_PATH = PRODUCT.wellKnownPath;
export const DNS_TXT_PREFIX = PRODUCT.dnsTxtPrefix;
/** Successful verifications are rechecked after this long. */
export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export type VerificationMethod = 'well-known' | 'dns';

export interface VerificationResult {
  verified: boolean;
  method?: VerificationMethod;
  /** Where the token was found, or what was checked. */
  detail: string;
}

export interface VerificationDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  resolveTxt: (host: string) => Promise<string[][]>;
  now: () => number;
}

export const defaultVerificationDeps: VerificationDeps = {
  fetch: (url, init) => fetch(url, init),
  resolveTxt: (host) => dnsResolveTxt(host),
  now: () => Date.now(),
};

/** Checks https://<host>/.well-known/shakedown.txt for the token (one token per line). */
async function checkWellKnown(host: string, token: string, deps: VerificationDeps) {
  const url = `https://${host}${WELL_KNOWN_PATH}`;
  try {
    const res = await deps.fetch(url, {
      redirect: 'manual', // a redirect elsewhere does not prove ownership of this host
      headers: { 'user-agent': userAgent() },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status !== 200) return false;
    const body = (await res.text()).slice(0, 10_000);
    return body.split(/\r?\n/).some((line) => line.trim() === token);
  } catch {
    return false;
  }
}

/** Checks for a TXT record "shakedown-verification=<token>" on the host or a parent domain. */
async function checkDns(host: string, token: string, deps: VerificationDeps) {
  for (const name of hostAndParents(host)) {
    try {
      const records = await deps.resolveTxt(name);
      if (records.some((chunks) => chunks.join('').trim() === `${DNS_TXT_PREFIX}${token}`)) {
        return name;
      }
    } catch {
      // NXDOMAIN / no TXT records: try the parent.
    }
  }
  return undefined;
}

export async function verifyOwnership(
  rawHost: string,
  token: string,
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<VerificationResult> {
  const host = normalizeHost(rawHost);
  if (await checkWellKnown(host, token, deps)) {
    return { verified: true, method: 'well-known', detail: `https://${host}${WELL_KNOWN_PATH}` };
  }
  const dnsName = await checkDns(host, token, deps);
  if (dnsName) return { verified: true, method: 'dns', detail: `TXT ${dnsName}` };
  return { verified: false, detail: `checked ${WELL_KNOWN_PATH} and DNS TXT` };
}

interface CacheEntry {
  method: VerificationMethod;
  detail: string;
  expiresAt: number;
}

/**
 * Per-host cache of successful verifications. Keyed by host and a hash of the token,
 * so changing the token forces a recheck. Failures are never cached.
 */
export class VerificationCache {
  readonly #entries = new Map<string, CacheEntry>();
  readonly #file: string | undefined;
  readonly #ttlMs: number;

  constructor(options: { file?: string; ttlMs?: number } = {}) {
    this.#file = options.file;
    this.#ttlMs = options.ttlMs ?? VERIFICATION_TTL_MS;
  }

  static key(host: string, token: string): string {
    const hash = createHash('sha256').update(token).digest('hex').slice(0, 16);
    return `${normalizeHost(host)}#${hash}`;
  }

  async load(): Promise<void> {
    if (!this.#file) return;
    try {
      const data = JSON.parse(await readFile(this.#file, 'utf8')) as Record<string, CacheEntry>;
      for (const [k, v] of Object.entries(data)) this.#entries.set(k, v);
    } catch {
      // Missing or unreadable cache: start empty.
    }
  }

  get(host: string, token: string, now: number): CacheEntry | undefined {
    const entry = this.#entries.get(VerificationCache.key(host, token));
    return entry && entry.expiresAt > now ? entry : undefined;
  }

  async set(
    host: string,
    token: string,
    value: { method: VerificationMethod; detail: string },
    now: number,
  ): Promise<void> {
    this.#entries.set(VerificationCache.key(host, token), {
      ...value,
      expiresAt: now + this.#ttlMs,
    });
    if (this.#file) {
      await mkdir(dirname(this.#file), { recursive: true });
      await writeFile(
        this.#file,
        `${JSON.stringify(Object.fromEntries(this.#entries), null, 2)}\n`,
      );
    }
  }
}
