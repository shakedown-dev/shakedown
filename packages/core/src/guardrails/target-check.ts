import { PRODUCT, type TargetsConfig } from '@shakedown-dev/spec';
import { classifyHost, matchesAllowedHost, normalizeHost } from './hosts.js';
import {
  DNS_TXT_PREFIX,
  defaultVerificationDeps,
  type VerificationCache,
  type VerificationDeps,
  verifyOwnership,
  WELL_KNOWN_PATH,
} from './verification.js';

export type TargetDecision =
  | {
      allowed: true;
      host: string;
      reason: 'loopback' | 'private' | 'local-domain' | 'allowed-host' | 'verified' | 'cached';
      detail?: string;
    }
  | { allowed: false; host: string; message: string };

export class TargetRefusedError extends Error {
  readonly host: string;
  constructor(host: string, message: string) {
    super(message);
    this.name = 'TargetRefusedError';
    this.host = host;
  }
}

function refusal(host: string, token: string | undefined): string {
  const lines = [
    `Refusing to run against "${host}": it is a public host and ${PRODUCT.name} could not verify that you own it.`,
    `${PRODUCT.name} only tests apps you build or own. To continue, do one of the following:`,
  ];
  if (!token) {
    lines.push(
      `  0. First set targets.verificationToken in ${PRODUCT.configFile} (a random string of 16+ characters).`,
    );
  }
  const t = token ?? '<your token>';
  lines.push(
    `  1. Serve https://${host}${WELL_KNOWN_PATH} containing the line: ${t}`,
    `  2. Or add a DNS TXT record on ${host} (or a parent domain): ${DNS_TXT_PREFIX}${t}`,
    `  3. Or, if this is your own non-public environment, add it to targets.allowedHosts in ${PRODUCT.configFile}.`,
  );
  return lines.join('\n');
}

export interface TargetCheckOptions {
  targets: TargetsConfig;
  cache?: VerificationCache;
  deps?: VerificationDeps;
}

/**
 * Decides whether Shakedown may open a browser against `url`. Runs before any browser starts.
 * Loopback, private-network IP literals, .local/.internal and allowedHosts pass directly;
 * any other host must prove ownership via the well-known token file or a DNS TXT record.
 */
export async function checkTarget(
  url: string,
  options: TargetCheckOptions,
): Promise<TargetDecision> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { allowed: false, host: url, message: `Invalid target URL "${url}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allowed: false,
      host: parsed.host,
      message: `Unsupported protocol "${parsed.protocol}"; only http and https targets are allowed.`,
    };
  }

  const host = normalizeHost(parsed.hostname);
  const cls = classifyHost(host);
  if (cls !== 'public') return { allowed: true, host, reason: cls };
  if (matchesAllowedHost(host, options.targets.allowedHosts)) {
    return { allowed: true, host, reason: 'allowed-host' };
  }

  const token = options.targets.verificationToken;
  if (!token) return { allowed: false, host, message: refusal(host, undefined) };

  const deps = options.deps ?? defaultVerificationDeps;
  const now = deps.now();
  const cached = options.cache?.get(host, token, now);
  if (cached) return { allowed: true, host, reason: 'cached', detail: cached.detail };

  const result = await verifyOwnership(host, token, deps);
  if (result.verified && result.method) {
    await options.cache?.set(host, token, { method: result.method, detail: result.detail }, now);
    return { allowed: true, host, reason: 'verified', detail: result.detail };
  }
  return { allowed: false, host, message: refusal(host, token) };
}

/** Like checkTarget, but throws TargetRefusedError when the target is not allowed. */
export async function assertTargetAllowed(url: string, options: TargetCheckOptions) {
  const decision = await checkTarget(url, options);
  if (!decision.allowed) throw new TargetRefusedError(decision.host, decision.message);
  return decision;
}
