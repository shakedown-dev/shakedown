import { describe, expect, it } from 'vitest';
import { THEMES, tokensCss } from '../src/index.js';

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe('design tokens (D61)', () => {
  for (const [name, t] of Object.entries(THEMES)) {
    it(`${name}: every text color meets WCAG AA (4.5:1) on every background`, () => {
      const fails: string[] = [];
      for (const bg of ['bg', 'side', 'surface', 'surface2'] as const)
        for (const fg of ['ink', 'muted', 'accent', 'ok', 'bad', 'warn', 'ui'] as const) {
          const c = contrast(t[fg], t[bg]);
          if (c < 4.5) fails.push(`${fg} on ${bg}: ${c.toFixed(2)}`);
        }
      const onAccent = contrast(t.onAccent, t.accent);
      if (onAccent < 4.5) fails.push(`onAccent on accent: ${onAccent.toFixed(2)}`);
      if (contrast(t.bad, t.badBg) < 4.5) fails.push('bad on badBg');
      // Non-text: the focus ring, sync markers and acting bars need 3:1 against the page.
      for (const k of ['focus', 'sync', 'act'] as const)
        if (contrast(t[k], t.bg) < 3) fails.push(`${k} on bg`);
      expect(fails).toEqual([]);
    });
  }

  it('renders both themes, with an explicit override and the OS preference', () => {
    const css = tokensCss();
    expect(css).toContain(':root[data-theme=dark]');
    expect(css).toContain('prefers-color-scheme:dark');
    expect(tokensCss({ darkFirst: true })).toMatch(/^:root\{[^}]*--bg:#121417/);
  });
});
