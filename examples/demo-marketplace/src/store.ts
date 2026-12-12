import type { DatabaseSync } from 'node:sqlite';
import type { Listing, Order, OrderLine, User } from './db.js';
import { shipping, subtotal } from './pricing.js';

export type CartLines = Map<number, number>; // listing id -> qty

export type StoreError =
  | 'invalidLogin'
  | 'invalidQty'
  | 'notEnoughStock'
  | 'unavailable'
  | 'emptyCart'
  | 'invalidPrice'
  | 'duplicateSku'
  | 'notYours';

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

  listings(): Listing[] {
    return this.db.prepare('SELECT * FROM listings ORDER BY id').all() as unknown as Listing[];
  }

  activeListings(): Listing[] {
    return this.listings().filter((l) => l.status === 'active');
  }

  listing(id: number): Listing | undefined {
    return this.db.prepare('SELECT * FROM listings WHERE id = ?').get(id) as Listing | undefined;
  }

  /** Whether `qty` more units fit, given what is already in the cart. */
  canAdd(listing: Listing, qty: number, inCart: number): boolean {
    const available = listing.stock - inCart;
    return qty < available;
  }

  addToCart(
    cart: CartLines,
    listingId: number,
    qty: number,
  ): { ok: true } | { error: StoreError; left?: number } {
    if (!Number.isInteger(qty) || qty < 1) return { error: 'invalidQty' };
    const listing = this.listing(listingId);
    if (listing?.status !== 'active') return { error: 'unavailable' };
    const inCart = cart.get(listingId) ?? 0;
    if (!this.canAdd(listing, qty, inCart))
      return { error: 'notEnoughStock', left: listing.stock - inCart };
    cart.set(listingId, inCart + qty);
    return { ok: true };
  }

  cartView(cart: CartLines) {
    const lines = [...cart].flatMap(([id, qty]) => {
      const l = this.listing(id);
      return l ? [{ listing: l, qty, lineCents: l.price_cents * qty }] : [];
    });
    const sub = subtotal(lines.map((l) => ({ unitPriceCents: l.listing.price_cents, qty: l.qty })));
    const ship = shipping(sub);
    return { lines, subtotalCents: sub, shippingCents: ship, totalCents: sub + ship };
  }

  /**
   * Places the order and takes the payment. `quotedCents` is the total the buyer saw on the cart
   * page; the payment is taken for that amount so the buyer is never charged more than they
   * agreed to.
   */
  checkout(
    buyer: User,
    cart: CartLines,
    quotedCents?: number,
  ): { order: Order } | { error: StoreError } {
    const view = this.cartView(cart);
    const charged =
      Number.isInteger(quotedCents) && (quotedCents as number) > 0
        ? (quotedCents as number)
        : view.totalCents;
    if (view.lines.length === 0) return { error: 'emptyCart' };
    for (const l of view.lines) {
      if (l.listing.status !== 'active') return { error: 'unavailable' };
      if (l.qty > l.listing.stock) return { error: 'notEnoughStock' };
    }
    this.db.exec('BEGIN');
    try {
      const { lastInsertRowid } = this.db
        .prepare(
          'INSERT INTO orders (buyer_id, subtotal_cents, shipping_cents, total_cents, charged_cents) VALUES (?, ?, ?, ?, ?)',
        )
        .run(buyer.id, view.subtotalCents, view.shippingCents, view.totalCents, charged);
      const orderId = Number(lastInsertRowid);
      for (const l of view.lines) {
        this.db
          .prepare(
            'INSERT INTO order_lines (order_id, listing_id, qty, unit_price_cents) VALUES (?, ?, ?, ?)',
          )
          .run(orderId, l.listing.id, l.qty, l.listing.price_cents);
        this.db
          .prepare('UPDATE listings SET stock = stock - ? WHERE id = ?')
          .run(l.qty, l.listing.id);
      }
      this.db.exec('COMMIT');
      cart.clear();
      return { order: this.order(orderId) as Order };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  orders(): Order[] {
    return this.db.prepare('SELECT * FROM orders ORDER BY id').all() as unknown as Order[];
  }

  order(id: number): Order | undefined {
    return this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Order | undefined;
  }

  orderLines(orderId: number): Array<OrderLine & { sku: string; title: string }> {
    return this.db
      .prepare(
        'SELECT order_lines.*, listings.sku, listings.title FROM order_lines JOIN listings ON listings.id = order_lines.listing_id WHERE order_id = ? ORDER BY order_lines.id',
      )
      .all(orderId) as unknown as Array<OrderLine & { sku: string; title: string }>;
  }

  createListing(
    seller: User,
    sku: string,
    title: string,
    priceCents: number,
    stock: number,
  ): { ok: true } | { error: StoreError } {
    if (!Number.isInteger(priceCents) || priceCents <= 0) return { error: 'invalidPrice' };
    if (!Number.isInteger(stock) || stock < 0) return { error: 'invalidQty' };
    if (this.db.prepare('SELECT 1 FROM listings WHERE sku = ?').get(sku))
      return { error: 'duplicateSku' };
    this.db
      .prepare(
        'INSERT INTO listings (sku, seller_id, title, price_cents, stock) VALUES (?, ?, ?, ?, ?)',
      )
      .run(sku, seller.id, title, priceCents, stock);
    return { ok: true };
  }

  setPrice(seller: User, id: number, priceCents: number): { ok: true } | { error: StoreError } {
    const l = this.listing(id);
    if (!l || l.seller_id !== seller.id) return { error: 'notYours' };
    if (!Number.isInteger(priceCents) || priceCents <= 0) return { error: 'invalidPrice' };
    this.db.prepare('UPDATE listings SET price_cents = ? WHERE id = ?').run(priceCents, id);
    return { ok: true };
  }

  setStock(seller: User, id: number, stock: number): { ok: true } | { error: StoreError } {
    const l = this.listing(id);
    if (!l || l.seller_id !== seller.id) return { error: 'notYours' };
    if (!Number.isInteger(stock) || stock < 0) return { error: 'invalidQty' };
    this.db.prepare('UPDATE listings SET stock = ? WHERE id = ?').run(stock, id);
    return { ok: true };
  }

  suspend(id: number): boolean {
    return (
      this.db.prepare("UPDATE listings SET status = 'suspended' WHERE id = ?").run(id).changes > 0
    );
  }
}
