/**
 * Detects CAPTCHA and bot-challenge pages so a Shift can stop with a Finding.
 * Shakedown never tries to solve or bypass these. Detection only.
 */

export interface ChallengeInput {
  status?: number;
  headers?: Record<string, string>;
  url?: string;
  title?: string;
  html?: string;
}

export interface ChallengeMatch {
  provider: string;
  reason: string;
}

const PROVIDERS: Array<{ provider: string; patterns: RegExp[] }> = [
  {
    provider: 'Google reCAPTCHA',
    patterns: [
      /google\.com\/recaptcha/i,
      /recaptcha\/api\.js/i,
      /class=["'][^"']*\bg-recaptcha\b/i,
    ],
  },
  {
    provider: 'hCaptcha',
    patterns: [/hcaptcha\.com\/1\/api\.js/i, /class=["'][^"']*\bh-captcha\b/i],
  },
  {
    provider: 'Cloudflare Turnstile',
    patterns: [/challenges\.cloudflare\.com\/turnstile/i, /class=["'][^"']*\bcf-turnstile\b/i],
  },
  {
    provider: 'Cloudflare challenge',
    patterns: [/\/cdn-cgi\/challenge-platform\//i, /__cf_chl_/i, /\bcf-chl-/i],
  },
  { provider: 'DataDome', patterns: [/captcha-delivery\.com/i, /geo\.captcha-delivery/i] },
  {
    provider: 'HUMAN (PerimeterX)',
    patterns: [/\bpx-captcha\b/i, /_pxCaptcha/i, /captcha\.px-cdn/i],
  },
  {
    provider: 'AWS WAF CAPTCHA',
    patterns: [/captcha\.awswaf\.com/i, /\bawsWafCookieDomainList\b/i],
  },
  { provider: 'Arkose Labs', patterns: [/arkoselabs\.com/i, /\bfuncaptcha\b/i] },
];

const GENERIC_BODY = [
  /verify (that )?you are (a )?human/i,
  /are you a robot/i,
  /complete the security check/i,
  /checking your browser before accessing/i,
  /please enable (javascript and )?cookies to continue/i,
];

const CHALLENGE_TITLES = [/^just a moment\.{0,3}$/i, /^attention required!? \| cloudflare$/i];

export function detectChallenge(input: ChallengeInput): ChallengeMatch | null {
  const html = input.html ?? '';
  const headers = Object.fromEntries(
    Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );

  if (headers['cf-mitigated']?.toLowerCase() === 'challenge') {
    return { provider: 'Cloudflare challenge', reason: 'response header cf-mitigated: challenge' };
  }

  for (const { provider, patterns } of PROVIDERS) {
    const hit = patterns.find((p) => p.test(html) || (input.url ? p.test(input.url) : false));
    if (hit) return { provider, reason: `page matches ${hit.source}` };
  }

  const title = input.title?.trim() ?? '';
  const titleHit = CHALLENGE_TITLES.find((p) => p.test(title));
  if (titleHit) return { provider: 'bot challenge', reason: `page title "${title}"` };

  const status = input.status ?? 200;
  if (status === 429) {
    return { provider: 'rate limit', reason: 'HTTP 429 Too Many Requests from the target' };
  }
  if (status === 403 || status === 503) {
    const bodyHit = GENERIC_BODY.find((p) => p.test(html));
    if (bodyHit) return { provider: 'bot challenge', reason: `HTTP ${status} with challenge text` };
  }
  return null;
}
