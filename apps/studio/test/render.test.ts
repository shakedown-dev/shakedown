import { describe, expect, it } from 'vitest';
import { multiLivePage } from '../src/live-page.js';
import { page, reportPage } from '../src/render.js';

describe('Studio pages (D61)', () => {
  it('lay out user text by its own direction, so Arabic reads right to left', () => {
    const project = {
      root: '/x',
      config: undefined,
      configFile: undefined,
      productMap: undefined,
      roles: new Map(),
      days: new Map([
        [
          'ar',
          {
            kind: 'Day',
            version: 1,
            id: 'ar',
            title: 'يوم مزدحم في الصيدلية',
            description: 'الكاشير يبيع أثناء استلام الشحنة',
            roles: ['cashier'],
            status: 'draft',
            steps: [
              {
                id: 's',
                role: 'cashier',
                description: 'يبيع عشر علب',
                routes: [],
                testLinks: [],
                expectations: [],
              },
            ],
          },
        ],
      ]),
      dayFiles: new Map(),
      scripts: new Map(),
      invariants: new Map(),
      invariantFiles: new Map(),
      recordings: new Map(),
      staleApprovals: [],
      issues: [],
    } as never;
    const html = reportPage(project, undefined);
    expect(html).toContain('<bdi>يوم مزدحم في الصيدلية</bdi>');
    expect(html).toContain('<bdi>يبيع عشر علب</bdi>');
  });

  it('are keyboard usable: a skip link, labelled navigation, visible focus, no click-only controls', () => {
    for (const html of [
      page('x', '<main id="main"></main>'),
      multiLivePage([{ id: 'd', label: 'D', multi: true }]),
    ]) {
      expect(html).toMatch(/<a class="skip" href="#/);
      expect(html).toContain('<nav aria-label="Studio">');
      expect(html).toContain(':focus-visible{outline:2px solid var(--focus)');
      expect(html).not.toMatch(/<div[^>]*onclick/);
      expect(html).toContain('prefers-reduced-motion');
    }
  });
});
