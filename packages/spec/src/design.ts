/**
 * Design tokens (D61): the one file the final name, logo and colors drop into. Studio's CSS,
 * the live view, the terminal and the PR comment all read from here; nothing else hard-codes a
 * color, a font or a status symbol. Next to `product.ts` for the same reason: a rebrand is an
 * edit here plus `pnpm rename-product`.
 *
 * Direction (picked 2026-12-13): the live view follows "Signal" (dark-first, dense, a control
 * room); the report follows "Neutral pro" (balanced, medium density). Both share these tokens.
 * Every text/background pair below meets WCAG AA; `packages/spec/test/design.test.ts` checks.
 */

/** One theme: every color Studio uses. */
export interface ThemeColors {
  /** Page background. */
  bg: string;
  /** Cards, panels, the app bar. */
  surface: string;
  /** Inset areas: screens, code, hover. */
  surface2: string;
  line: string;
  /** Body text and its quieter variant (both AA on bg, surface and surface2). */
  ink: string;
  muted: string;
  accent: string;
  /** Text on an accent-colored button. */
  onAccent: string;
  ok: string;
  bad: string;
  warn: string;
  /** Sync points and running state. */
  sync: string;
  /** Focus ring. */
  focus: string;
}

export const THEMES: Record<'light' | 'dark', ThemeColors> = {
  light: {
    bg: '#F6F7F9',
    surface: '#FFFFFF',
    surface2: '#EEF0F3',
    line: '#DCE0E6',
    ink: '#14171C',
    muted: '#535C69',
    accent: '#5B45C2',
    onAccent: '#FFFFFF',
    ok: '#13794A',
    bad: '#C42B32',
    warn: '#8F5700',
    sync: '#3A55C4',
    focus: '#5B45C2',
  },
  dark: {
    bg: '#0A0D12',
    surface: '#11161D',
    surface2: '#18202A',
    line: '#27303C',
    ink: '#E8EDF3',
    muted: '#97A3B3',
    accent: '#A595FF',
    onAccent: '#0A0D12',
    ok: '#3DDC97',
    bad: '#FF7070',
    warn: '#F5B94A',
    sync: '#86A8FF',
    focus: '#A595FF',
  },
};

export const TYPE = {
  /** System fonts only: no font files to ship or download (D61). */
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  /** Base sizes in px: the report reads at 14, the live view is denser at 13. */
  base: 14,
  dense: 13,
  /** Type scale in px. */
  scale: { xs: 11, sm: 12, md: 14, lg: 16, xl: 20, xxl: 28 },
} as const;

/** Spacing (4 px grid), corner radius and motion. */
export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 } as const;
export const RADIUS = { sm: 4, md: 8, lg: 10, pill: 999 } as const;
export const MOTION = {
  /** State changes (status, chips): short and quiet. */
  fast: '150ms cubic-bezier(.2,.7,.2,1)',
  /** Live frames cross-fade. */
  frame: '120ms linear',
  /** A business rule's light pulses once when it changes. */
  pulse: '600ms ease-out',
} as const;

/**
 * The placeholder mark until the final name and logo (D38): a neutral rounded square with two
 * offset bars, drawn in the accent color. Replace this SVG to rebrand.
 */
export function markSvg(size = 22): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="currentColor" opacity=".16"/><rect x="5" y="7" width="10" height="3" rx="1.5" fill="currentColor"/><rect x="9" y="14" width="10" height="3" rx="1.5" fill="currentColor"/></svg>`;
}

/** Severity, most severe first: the label everywhere, and its mark in the PR comment. */
export const SEVERITY_STYLE = {
  'data-corruption': { label: 'data corruption', mark: '🟥', tone: 'bad' },
  'blocked-workflow': { label: 'blocked workflow', mark: '🟧', tone: 'bad' },
  'wrong-value': { label: 'wrong value', mark: '🟨', tone: 'warn' },
  friction: { label: 'friction', mark: '🟦', tone: 'sync' },
  cosmetic: { label: 'cosmetic', mark: '⬜', tone: 'muted' },
} as const;

/**
 * Terminal symbols and colors. One symbol per meaning across every command; colors are the 16
 * basic ANSI colors (they follow the user's terminal theme, so they read in light and dark
 * terminals) and are off with NO_COLOR, when not a terminal, or with --no-color.
 */
export const TERMINAL = {
  symbols: {
    pass: '✓',
    fail: '✗',
    stop: '■',
    skip: '·',
    look: '?',
    warn: '!',
    sync: '⇄',
    info: '›',
  },
  /** ANSI SGR codes. */
  colors: {
    pass: '32',
    fail: '31',
    stop: '31',
    skip: '2',
    look: '33',
    warn: '33',
    sync: '36',
    info: '2',
    bold: '1',
    dim: '2',
  },
} as const;

/** CSS custom properties for a theme, as `--name: value;` lines. */
export function themeCss(t: ThemeColors): string {
  return Object.entries(t)
    .map(([k, v]) => `--${k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)}:${v}`)
    .join(';');
}

/**
 * The token stylesheet: light by default, dark by the OS setting, and either one forced with
 * `data-theme` on <html>. `live` makes dark the default (the live view records in dark).
 */
export function tokensCss(options: { darkFirst?: boolean } = {}): string {
  const [first, second] = options.darkFirst
    ? (['dark', 'light'] as const)
    : (['light', 'dark'] as const);
  const fixed = Object.entries(SPACE)
    .map(([k, v]) => `--s${k}:${v}px`)
    .concat(
      Object.entries(RADIUS).map(([k, v]) => `--r-${k}:${v}px`),
      [
        `--sans:${TYPE.sans}`,
        `--mono:${TYPE.mono}`,
        `--fast:${MOTION.fast}`,
        `--frame:${MOTION.frame}`,
        `--pulse:${MOTION.pulse}`,
      ],
    )
    .join(';');
  return [
    `:root{${fixed};${themeCss(THEMES[first])};color-scheme:${first}}`,
    `@media (prefers-color-scheme:${second}){:root:not([data-theme]){${themeCss(THEMES[second])};color-scheme:${second}}}`,
    `:root[data-theme=light]{${themeCss(THEMES.light)};color-scheme:light}`,
    `:root[data-theme=dark]{${themeCss(THEMES.dark)};color-scheme:dark}`,
  ].join('\n');
}
