import { describe, expect, it } from 'vitest';
import { colorLine, wantsColor } from '../src/color.js';

describe('terminal color (D61)', () => {
  it('colors a line by its status symbol and leaves the text alone', () => {
    expect(colorLine('✓ Run passed')).toBe('\x1b[32m✓ Run passed\x1b[0m');
    expect(colorLine('  ✗ F1 data corruption: x')).toBe('  \x1b[31m✗ F1 data corruption: x\x1b[0m');
    expect(colorLine('? Needs a look (1): ...')).toBe('\x1b[33m? Needs a look (1): ...\x1b[0m');
    expect(colorLine('      repro: x')).toBe('      repro: x');
    expect(colorLine('Findings (2)')).toBe('\x1b[1mFindings (2)\x1b[22m');
  });

  it('respects NO_COLOR and --no-color', () => {
    expect(wantsColor([], { NO_COLOR: '' })).toBe(false);
    expect(wantsColor(['--no-color'], { FORCE_COLOR: '1' })).toBe(false);
    expect(wantsColor([], { FORCE_COLOR: '1' })).toBe(true);
  });
});
