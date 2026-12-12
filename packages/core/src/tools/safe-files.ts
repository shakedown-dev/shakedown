import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { PRODUCT } from '@shakedown-dev/spec';

/**
 * Files no tool may read or return: secrets and credentials, whatever the agent asks for.
 * The host agent may have its own file access; Shakedown's tools never widen it.
 */
const SECRET_FILE =
  /(^|[\\/])(\.env(\..*)?|\.npmrc|\.pypirc|\.netrc|id_[a-z0-9]+|.*\.(pem|key|p12|pfx|jks|keystore)|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|service-account.*\.json)$/i;
const SKIP_DIR = new RegExp(
  `(^|[\\\\/])(node_modules|\\.git|dist|build|out|coverage|\\.next|\\.nuxt|\\.turbo|${PRODUCT.stateDir.replace('.', '\\.')}|vendor|venv|\\.venv|__pycache__|target)([\\\\/]|$)`,
);

export function isSecretFile(path: string): boolean {
  return SECRET_FILE.test(path) && !/\.example$|\.sample$|\.template$/i.test(path);
}

export function isSkippedPath(path: string): boolean {
  return SKIP_DIR.test(path);
}

/**
 * Resolves a repo-relative path and refuses anything outside the repo (including through
 * symlinks) or any secret file. Returns the absolute path.
 */
export async function safeRepoPath(repoRoot: string, path: string): Promise<string> {
  const root = await realpath(repoRoot);
  const abs = resolve(root, path);
  const real = await realpath(abs).catch(() => abs);
  const rel = relative(root, real);
  if (rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
    throw new Error(`"${path}" is outside the repository.`);
  }
  if (isSecretFile(rel))
    throw new Error(`"${path}" looks like a secrets file; tools never read it.`);
  return real;
}

const SECRET_VALUE_PATTERNS: RegExp[] = [
  // key = value / key: value where the key looks secret
  /((?:pass(?:word)?|secret|token|api[-_]?key|private[-_]?key|client[-_]?secret|auth)[\w-]*["']?\s*[:=]\s*["']?)([^\s"',;]{6,})/gi,
  // connection strings with credentials
  /(\b[a-z][a-z0-9+.-]*:\/\/[^:/\s]+:)([^@\s]{3,})(@)/gi,
  // well-known token shapes
  /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
  // bearer tokens
  /(Bearer\s+)([A-Za-z0-9._~+/=-]{12,})/g,
];

/**
 * Pattern-based redaction for text tools return (file excerpts, logs). Complements `redact`,
 * which removes known secret values. Errs on the side of hiding.
 */
export function redactSecretPatterns(text: string): string {
  let out = text;
  // Bearer first: the key pattern would otherwise take "Bearer" itself as the value.
  out = out.replace(SECRET_VALUE_PATTERNS[3] as RegExp, (_m, a: string) => `${a}[REDACTED]`);
  out = out.replace(SECRET_VALUE_PATTERNS[0] as RegExp, (_m, k: string) => `${k}[REDACTED]`);
  out = out.replace(
    SECRET_VALUE_PATTERNS[1] as RegExp,
    (_m, a: string, _p, b: string) => `${a}[REDACTED]${b}`,
  );
  out = out.replace(SECRET_VALUE_PATTERNS[2] as RegExp, '[REDACTED]');
  return out;
}
