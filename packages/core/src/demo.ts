import { homedir, userInfo } from 'node:os';
import { PRODUCT } from '@shakedown-dev/spec';

/**
 * Demo mode (D60): what a recording must never show. Absolute paths become relative to the repo
 * (or start with ~), the OS user name and the git user become "you", and an e-mail address
 * becomes "you@example.com". Display only: results and files are never changed.
 */
export type DemoScrub = (text: string) => string;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Both slash styles of a path, and its URL-encoded forms. */
function variants(p: string): string[] {
  const fwd = p.replaceAll('\\', '/');
  const back = p.replaceAll('/', '\\');
  const out = new Set([
    p,
    fwd,
    back,
    encodeURI(fwd),
    encodeURIComponent(fwd),
    fwd.replace(/^([A-Za-z]):/, '/$1:'),
  ]);
  // JSON-escaped backslashes, as paths appear inside serialized events.
  out.add(back.replaceAll('\\', '\\\\'));
  return [...out].filter((v) => v.length > 3).sort((a, b) => b.length - a.length);
}

export function demoScrubber(options: { repoRoot: string; names?: string[] }): DemoScrub {
  const home = homedir();
  let user = '';
  try {
    user = userInfo().username;
  } catch {
    // no user info: nothing to hide
  }
  const pairs: [RegExp, string][] = [];
  for (const v of variants(options.repoRoot.replace(/[\\/]+$/, '')))
    pairs.push([new RegExp(`${escapeRe(v)}(?=[\\\\/]|$|[^\\w.-])[\\\\/]?`, 'gi'), '']);
  for (const v of variants(home)) pairs.push([new RegExp(escapeRe(v), 'gi'), '~']);
  const names = [user, ...(options.names ?? [])].filter((n) => n && n.length > 1);
  return (text: string) => {
    let t = text;
    for (const [re, to] of pairs) t = t.replace(re, to);
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, 'you@example.com');
    for (const n of names) t = t.replace(new RegExp(`\\b${escapeRe(n)}\\b`, 'gi'), 'you');
    return t;
  };
}

/** Demo mode is on with `--demo` or `<PREFIX>_DEMO=1`, so child processes and Studio follow. */
export function demoFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[`${PRODUCT.envPrefix}DEMO`] === '1';
}
