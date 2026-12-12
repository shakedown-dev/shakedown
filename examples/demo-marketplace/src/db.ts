import { DatabaseSync } from 'node:sqlite';

export type RoleId = 'buyer' | 'seller' | 'admin';

export interface User {
  id: number;
  username: string;
  role: RoleId;
  display_name: string;
}

export interface Listing {
  id: number;
  sku: string;
  seller_id: number;
  title: string;
  price_cents: number;
  stock: number;
  status: 'active' | 'suspended';
}

export interface Order {
  id: number;
  buyer_id: number;
  subtotal_cents: number;
  shipping_cents: number;
  total_cents: number;
  /** What the buyer's payment was taken for. */
  charged_cents: number;
}

export interface OrderLine {
  id: number;
  order_id: number;
  listing_id: number;
  qty: number;
  unit_price_cents: number;
}

const SCHEMA = `
DROP TABLE IF EXISTS order_lines;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS listings;
DROP TABLE IF EXISTS users;
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT NOT NULL
);
CREATE TABLE listings (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  stock INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  buyer_id INTEGER NOT NULL REFERENCES users(id),
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  charged_cents INTEGER NOT NULL
);
CREATE TABLE order_lines (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  qty INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL
);
`;

/** Synthetic demo data. The same every time, so Runs repeat exactly. */
export const SEED = {
  users: [
    { username: 'buyer1', password: 'demo-buyer', role: 'buyer', display_name: 'Sam (buyer)' },
    { username: 'seller1', password: 'demo-seller', role: 'seller', display_name: 'Rana (seller)' },
    { username: 'admin1', password: 'demo-admin', role: 'admin', display_name: 'Lee (admin)' },
  ],
  listings: [
    { sku: 'MUG-CLAY', title: 'Clay mug', price_cents: 1200, stock: 3 },
    { sku: 'TOTE-LINEN', title: 'Linen tote', price_cents: 1850, stock: 10 },
    { sku: 'BOARD-WALNUT', title: 'Walnut board', price_cents: 3200, stock: 5 },
    { sku: 'CANDLE-BEE', title: 'Beeswax candle', price_cents: 725, stock: 20 },
  ],
} as const;

export function resetDatabase(db: DatabaseSync): void {
  db.exec(SCHEMA);
  const user = db.prepare(
    'INSERT INTO users (username, password, role, display_name) VALUES (?, ?, ?, ?)',
  );
  for (const u of SEED.users) user.run(u.username, u.password, u.role, u.display_name);
  const sellerId = 2;
  const listing = db.prepare(
    'INSERT INTO listings (sku, seller_id, title, price_cents, stock) VALUES (?, ?, ?, ?, ?)',
  );
  for (const l of SEED.listings) listing.run(l.sku, sellerId, l.title, l.price_cents, l.stock);
}

export function openDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  resetDatabase(db);
  return db;
}
