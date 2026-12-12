import { describe, expect, it } from 'vitest';
import { isGif, safeClipPath, sanitizeBody } from '../src/sanitize.mjs';

describe('the bundle is untrusted (D58)', () => {
  const clipUrl = (p) =>
    p === 'clips/a.gif' ? { href: 'https://raw.example/a.gif', embed: true } : undefined;

  it('neutralizes mentions and strips HTML except formatting', () => {
    const out = sanitizeBody(
      '@octocat please <script>alert(1)</script><img src="https://evil.example/x.png"> <details open><summary>x</summary></details> ping @org/team',
      { clipUrl },
    );
    expect(out).not.toMatch(/@octocat/);
    expect(out).toContain('@‍octocat');
    expect(out).toContain('@‍org/team');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('evil.example');
    expect(out).toContain('<details open><summary>x</summary></details>');
  });

  it('turns only known clip placeholders into images', () => {
    const out = sanitizeBody('__CLIP__(clips/a.gif) __CLIP__(clips/b.gif) __CLIP__(../x.gif)', {
      clipUrl,
    });
    expect(out).toContain('<img src="https://raw.example/a.gif"');
    expect(out).not.toContain('b.gif');
    expect(out).not.toMatch(/<img[^>]+x\.gif/);
  });

  it('accepts only small GIFs with safe names', () => {
    expect(isGif(Buffer.from('GIF89a................'))).toBe(true);
    expect(isGif(Buffer.from('<svg onload=alert(1)>....'))).toBe(false);
    expect(safeClipPath('clips/buyer-x.gif')).toBe(true);
    expect(safeClipPath('../clips/a.gif')).toBe(false);
    expect(safeClipPath('/etc/a.gif')).toBe(false);
    expect(safeClipPath('clips/a.svg')).toBe(false);
  });
});
