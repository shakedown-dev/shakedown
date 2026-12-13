/**
 * Design tokens (D61, D63): the one file the final name, logo and colors drop into. Studio's
 * CSS, the live view, the terminal and the PR comment all read from here; nothing else
 * hard-codes a color, a font or a status symbol. Next to `product.ts` for the same reason: a
 * rebrand is an edit here plus `pnpm rename-product`.
 *
 * Direction D (2026-12-13): IBM Plex type, quiet colors where ink is the only accent and color
 * means status, the shift clock as the signature. Every text/background pair below meets WCAG
 * AA; `packages/spec/test/design.test.ts` checks.
 */

/** One theme: every color Studio uses. */
export interface ThemeColors {
  /** Page background. */
  bg: string;
  /** The sidebar. */
  side: string;
  /** Inset areas: code, toolbars, screens, row hover. */
  surface: string;
  /** Selected rows and the current sidebar item. */
  surface2: string;
  /** Borders and table header rules. */
  line: string;
  /** Row dividers, quieter than `line`. */
  soft: string;
  /** Body text and its quieter variant (both AA on every background above). */
  ink: string;
  muted: string;
  /** The accent is ink: primary buttons, the current tab, focus. */
  accent: string;
  /** Text on an accent-colored button. */
  onAccent: string;
  /** Status colors: passed, failed (with its tint), needs a look, UI changed. */
  ok: string;
  bad: string;
  badBg: string;
  warn: string;
  ui: string;
  /** Non-text: sync point markers. */
  sync: string;
  /** Non-text: swimlane bars for acting and waiting. */
  act: string;
  wait: string;
  /** Focus ring. */
  focus: string;
}

export const THEMES: Record<'light' | 'dark', ThemeColors> = {
  light: {
    bg: '#FFFFFF',
    side: '#F6F7F8',
    surface: '#F4F5F7',
    surface2: '#E6E9ED',
    line: '#E1E4E8',
    soft: '#EDEFF2',
    ink: '#16191D',
    muted: '#5A626E',
    accent: '#16191D',
    onAccent: '#FFFFFF',
    ok: '#146C42',
    bad: '#B42318',
    badBg: '#FCEDEB',
    warn: '#8A5400',
    ui: '#2F4F7F',
    sync: '#7D848F',
    act: '#3B4350',
    wait: '#C3C8CF',
    focus: '#16191D',
  },
  dark: {
    bg: '#121417',
    side: '#16191C',
    surface: '#1B1E22',
    surface2: '#262A30',
    line: '#2C3036',
    soft: '#22262B',
    ink: '#ECEEF0',
    muted: '#9BA3AE',
    accent: '#ECEEF0',
    onAccent: '#121417',
    ok: '#57AB5A',
    bad: '#F47067',
    badBg: '#3A1E1C',
    warn: '#D9A13B',
    ui: '#8CA8D8',
    sync: '#7D848F',
    act: '#C9CED5',
    wait: '#4A5058',
    focus: '#ECEEF0',
  },
};

/** The bundled font files (SIL OFL 1.1), served by Studio from its own assets folder. */
export const FONT_FILES = [
  { family: 'IBM Plex Sans', file: 'plex-sans-latin.woff2', weight: '400 600', range: 'latin' },
  { family: 'IBM Plex Mono', file: 'plex-mono-400-latin.woff2', weight: '400', range: 'latin' },
  { family: 'IBM Plex Mono', file: 'plex-mono-500-latin.woff2', weight: '500 600', range: 'latin' },
  {
    family: 'IBM Plex Sans Arabic',
    file: 'plex-sans-arabic-400.woff2',
    weight: '400 500',
    range: 'arabic',
  },
  {
    family: 'IBM Plex Sans Arabic',
    file: 'plex-sans-arabic-600.woff2',
    weight: '600',
    range: 'arabic',
  },
] as const;

const RANGES = {
  latin:
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  arabic:
    'U+0600-06FF,U+0750-077F,U+0870-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FEFC',
} as const;

export const TYPE = {
  /** Plex first (bundled with Studio); system fonts if a file can't load. */
  sans: '"IBM Plex Sans", "IBM Plex Sans Arabic", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", Arial, sans-serif',
  mono: '"IBM Plex Mono", ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  /** Body 14/20, small 12/16; mono never below 12. */
  base: 14,
  line: 20,
  small: 12,
  smallLine: 16,
  /** Type scale in px. */
  scale: { sm: 12, md: 14, lg: 16, xl: 22 },
} as const;

/** Spacing (4 px grid), corner radius by role, and motion. */
export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 } as const;
/** sm: chips and bars; md: controls; lg: panels. Rows have none. */
export const RADIUS = { sm: 2, md: 4, lg: 6 } as const;
export const MOTION = {
  /** State changes only: short and quiet. No shadows, no decoration. */
  fast: '150ms cubic-bezier(.2,.7,.2,1)',
  /** Live frames cross-fade. */
  frame: '120ms linear',
} as const;

/**
 * The placeholder mark until the final name and logo (D38): three offset bars, a shift clock in
 * miniature, drawn in the current text color. Replace this SVG to rebrand.
 */
export function markSvg(size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="1" y="2" width="9" height="2.5" fill="currentColor"/><rect x="5" y="6.75" width="10" height="2.5" fill="currentColor"/><rect x="3" y="11.5" width="7" height="2.5" fill="currentColor"/></svg>`;
}

/** Severity, most severe first: the label everywhere, and its mark in the PR comment. */
export const SEVERITY_STYLE = {
  'data-corruption': { label: 'data corruption', mark: '🟥', tone: 'bad' },
  'blocked-workflow': { label: 'blocked workflow', mark: '🟧', tone: 'bad' },
  'wrong-value': { label: 'wrong value', mark: '🟨', tone: 'warn' },
  friction: { label: 'friction', mark: '🟦', tone: 'ui' },
  cosmetic: { label: 'cosmetic', mark: '⬜', tone: 'muted' },
} as const;

/**
 * Terminal symbols and colors. One symbol per meaning across every command, each with an ASCII
 * fallback for terminals that can't draw it; colors are the 16 basic ANSI colors (they follow
 * the user's terminal theme) and are off with NO_COLOR, when not a terminal, or --no-color.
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
  ascii: {
    pass: 'ok',
    fail: 'x',
    stop: '#',
    skip: '-',
    look: '?',
    warn: '!',
    sync: '<>',
    info: '>',
  },
  /** The one spinner, and its ASCII form. */
  spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  spinnerAscii: ['-', '\\', '|', '/'],
  /** Tree and progress glyphs, and their ASCII forms. */
  tree: { mid: '├', last: '└', bar: '━', rest: '─', times: '×' },
  treeAscii: { mid: '|-', last: '`-', bar: '#', rest: '-', times: 'x' },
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
    cmd: '36',
  },
} as const;

/** CSS custom properties for a theme, as `--name: value;` lines. */
export function themeCss(t: ThemeColors): string {
  return Object.entries(t)
    .map(([k, v]) => `--${k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)}:${v}`)
    .join(';');
}

/** `@font-face` rules for the bundled fonts, served under `base` (e.g. "/assets/fonts/"). */
export function fontFaceCss(base: string): string {
  return FONT_FILES.map(
    (f) =>
      `@font-face{font-family:"${f.family}";src:url(${base}${f.file}) format("woff2");font-weight:${f.weight};font-style:normal;font-display:swap;unicode-range:${RANGES[f.range]}}`,
  ).join('\n');
}

/**
 * The token stylesheet: follows the OS setting, and either theme forced with `data-theme` on
 * <html>. `darkFirst` makes dark the default when the OS says nothing (the live view records in
 * dark).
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
