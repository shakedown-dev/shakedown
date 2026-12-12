import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { detectChallenge, userAgent } from '../src/index.js';

describe('detectChallenge', () => {
  it.each([
    ['reCAPTCHA', '<script src="https://www.google.com/recaptcha/api.js"></script>'],
    ['hCaptcha', '<div class="h-captcha" data-sitekey="x"></div>'],
    ['Turnstile', '<div class="cf-turnstile"></div>'],
    ['Cloudflare', '<form action="/?__cf_chl_f_tk=abc"></form>'],
    ['DataDome', '<iframe src="https://geo.captcha-delivery.com/captcha/"></iframe>'],
    ['PerimeterX', '<div id="px-captcha"></div>'],
    ['AWS WAF', '<script src="https://abc.captcha.awswaf.com/abc/jsapi.js"></script>'],
  ])('detects %s', (_name, html) => {
    expect(detectChallenge({ status: 200, html })).not.toBeNull();
  });

  it('detects the cf-mitigated header and challenge titles', () => {
    expect(
      detectChallenge({ status: 403, headers: { 'CF-Mitigated': 'challenge' } }),
    ).not.toBeNull();
    expect(detectChallenge({ status: 503, title: 'Just a moment...' })).not.toBeNull();
  });

  it('treats HTTP 429 as a stop signal', () => {
    expect(detectChallenge({ status: 429 })?.provider).toBe('rate limit');
  });

  it('detects 403 pages with challenge text', () => {
    expect(
      detectChallenge({ status: 403, html: '<p>Please verify you are a human to continue</p>' }),
    ).not.toBeNull();
  });

  it('does not flag an ordinary 403 permission page or a normal page', () => {
    expect(
      detectChallenge({ status: 403, html: '<h1>Forbidden</h1><p>Not your role.</p>' }),
    ).toBeNull();
    expect(detectChallenge({ status: 200, html: '<h1>Sell</h1>', title: 'Pharmacy' })).toBeNull();
  });
});

describe('userAgent', () => {
  it(`identifies ${PRODUCT.name} with a project link`, () => {
    // A user-agent product token has no spaces, whatever the display name.
    expect(userAgent('1.2.3')).toBe(
      `${PRODUCT.name.replace(/\s+/g, '')}/1.2.3 (+${PRODUCT.projectUrl})`,
    );
    expect(userAgent()).toMatch(
      new RegExp(
        `^${PRODUCT.name.replace(/\s+/g, '')}/\\d+\\.\\d+\\.\\d+ \\(\\+${PRODUCT.projectUrl.replace(/[./]/g, '\\$&')}\\)$`,
      ),
    );
  });
});
