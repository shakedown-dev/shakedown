import { describe, expect, it } from 'vitest';
import { describeRolePack, getRolePack, loadRolePacks, suggestRolePacks } from '../src/index.js';

describe('role packs', () => {
  it('loads the v1 packs, each valid and self-consistent', () => {
    const packs = loadRolePacks();
    expect(packs.map((p) => p.id)).toEqual([
      'crm-saas',
      'ecommerce-marketplace',
      'erp-backoffice',
      'social-community',
    ]);
    for (const p of packs) {
      const roles = new Set(p.roles.map((r) => r.id));
      for (const d of p.days) expect(roles).toContain(d.role);
      for (const c of p.collisions) for (const r of c.roles) expect(roles).toContain(r);
      const variants = new Set(p.days.map((d) => d.variant));
      expect(variants).toEqual(new Set(['normal', 'busy']));
    }
  });

  it('suggests the ERP pack for a till-and-stock app', () => {
    const [top] = suggestRolePacks({
      routes: ['/sell', '/sales/:id', '/stock', '/receive', '/receipts/:id/confirm'],
      entities: ['users', 'products', 'sales', 'receipts'],
      roles: ['cashier', 'pharmacist', 'stock_manager'],
    });
    expect(top?.id).toBe('erp-backoffice');
    expect(top?.confidence).toBeGreaterThan(0.7);
  });

  it('suggests the e-commerce pack for a marketplace', () => {
    const [top] = suggestRolePacks({
      routes: ['/listings', '/cart', '/checkout', '/orders/:id', '/seller/listings'],
      entities: ['listings', 'orders', 'order_lines', 'users'],
      roles: ['buyer', 'seller', 'admin'],
    });
    expect(top?.id).toBe('ecommerce-marketplace');
  });

  it('suggests the social pack for a posting app, and nothing strongly for an empty app', () => {
    expect(
      suggestRolePacks({
        routes: ['/feed', '/posts/:id/like', '/follow'],
        entities: ['posts', 'follows'],
        roles: ['moderator'],
      })[0]?.id,
    ).toBe('social-community');
    expect(suggestRolePacks({ routes: ['/'], entities: [], roles: [] })[0]?.confidence).toBe(0);
  });

  it('describes a pack compactly', () => {
    const text = describeRolePack(getRolePack('crm-saas')!, 'full');
    expect(text).toContain('typical days:');
    expect(text.length / 4).toBeLessThan(800);
  });
});
