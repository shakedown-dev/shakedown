import type { DatabaseSync } from 'node:sqlite';
import type { Product, Receipt, Sale, User } from './db.js';
import { bulkDiscount, lineTotal } from './pricing.js';

export type SaleError = 'unknownProduct' | 'invalidQty' | 'needsPharmacist' | 'notEnoughStock';

/** Data access and business rules. Kept apart from HTTP so it is easy to test. */
export class Store {
  constructor(private readonly db: DatabaseSync) {}

  login(username: string, password: string): User | undefined {
    return this.db
      .prepare(
        'SELECT id, username, role, display_name FROM users WHERE username = ? AND password = ?',
      )
      .get(username, password) as User | undefined;
  }

  user(id: number): User | undefined {
    return this.db
      .prepare('SELECT id, username, role, display_name FROM users WHERE id = ?')
      .get(id) as User | undefined;
  }

  products(): Product[] {
    return this.db.prepare('SELECT * FROM products ORDER BY sku').all() as unknown as Product[];
  }

  productBySku(sku: string): Product | undefined {
    return this.db.prepare('SELECT * FROM products WHERE sku = ?').get(sku) as Product | undefined;
  }

  product(id: number): Product | undefined {
    return this.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Product | undefined;
  }

  /**
   * How many units can be sold right now.
   * Counts units on open (not yet confirmed) delivery receipts as sellable.
   */
  availableToSell(product: Product): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(SUM(expected_qty), 0) AS pending FROM receipts WHERE product_id = ? AND status = 'open'",
      )
      .get(product.id) as { pending: number };
    return product.on_hand + row.pending;
  }

  sell(user: User, sku: string, qty: number): { sale: Sale } | { error: SaleError } {
    const product = this.productBySku(sku);
    if (!product) return { error: 'unknownProduct' };
    if (!Number.isInteger(qty) || qty < 1) return { error: 'invalidQty' };
    if (product.rx && user.role !== 'pharmacist') return { error: 'needsPharmacist' };
    if (qty > this.availableToSell(product)) return { error: 'notEnoughStock' };

    const gross = product.price_cents * qty;
    const discount = bulkDiscount(gross, qty);
    const total = lineTotal(product.price_cents, qty) - discount;

    this.db.prepare('UPDATE products SET on_hand = on_hand - ? WHERE id = ?').run(qty, product.id);
    const info = this.db
      .prepare(
        'INSERT INTO sales (user_id, product_id, qty, unit_price_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(user.id, product.id, qty, product.price_cents, discount, total);
    return { sale: this.sale(Number(info.lastInsertRowid)) as Sale };
  }

  sale(id: number): Sale | undefined {
    return this.db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as Sale | undefined;
  }

  openReceipt(user: User, supplier: string, sku: string, expectedQty: number) {
    const product = this.productBySku(sku);
    if (!product) return { error: 'unknownProduct' as const };
    if (!Number.isInteger(expectedQty) || expectedQty < 1) return { error: 'invalidQty' as const };
    const info = this.db
      .prepare(
        "INSERT INTO receipts (user_id, supplier, product_id, expected_qty, status) VALUES (?, ?, ?, ?, 'open')",
      )
      .run(user.id, supplier, product.id, expectedQty);
    return { receipt: this.receipt(Number(info.lastInsertRowid)) as Receipt };
  }

  receipt(id: number): Receipt | undefined {
    return this.db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as Receipt | undefined;
  }

  confirmReceipt(id: number, receivedQty: number) {
    const receipt = this.receipt(id);
    if (receipt?.status !== 'open') return { error: 'unknownReceipt' as const };
    if (!Number.isInteger(receivedQty) || receivedQty < 0) return { error: 'invalidQty' as const };
    this.db
      .prepare("UPDATE receipts SET received_qty = ?, status = 'confirmed' WHERE id = ?")
      .run(receivedQty, id);
    this.db
      .prepare('UPDATE products SET on_hand = on_hand + ? WHERE id = ?')
      .run(receivedQty, receipt.product_id);
    return { receipt: this.receipt(id) as Receipt };
  }
}
