import { DatabaseSync } from 'node:sqlite';

export type RoleId = 'cashier' | 'pharmacist' | 'stock_manager';

export interface User {
  id: number;
  username: string;
  role: RoleId;
  display_name: string;
}

export interface Product {
  id: number;
  sku: string;
  name_en: string;
  name_ar: string;
  price_cents: number;
  rx: number;
  on_hand: number;
}

export interface Sale {
  id: number;
  user_id: number;
  product_id: number;
  qty: number;
  unit_price_cents: number;
  discount_cents: number;
  total_cents: number;
}

export interface Receipt {
  id: number;
  user_id: number;
  supplier: string;
  product_id: number;
  expected_qty: number;
  received_qty: number | null;
  status: 'open' | 'confirmed';
}

const SCHEMA = `
DROP TABLE IF EXISTS sales;
DROP TABLE IF EXISTS receipts;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS users;
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT NOT NULL
);
CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  rx INTEGER NOT NULL DEFAULT 0,
  on_hand INTEGER NOT NULL
);
CREATE TABLE sales (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL
);
CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  supplier TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  expected_qty INTEGER NOT NULL,
  received_qty INTEGER,
  status TEXT NOT NULL
);
`;

/** Synthetic seed data. Same every time, so Runs are repeatable. */
export const SEED = {
  users: [
    {
      username: 'cashier1',
      password: 'demo-cashier',
      role: 'cashier',
      display_name: 'Mona (cashier)',
    },
    {
      username: 'pharma1',
      password: 'demo-pharmacist',
      role: 'pharmacist',
      display_name: 'Dr. Karim (pharmacist)',
    },
    {
      username: 'stock1',
      password: 'demo-stock',
      role: 'stock_manager',
      display_name: 'Hany (stock)',
    },
  ],
  products: [
    {
      sku: 'PARA-500',
      name_en: 'Paracetamol 500mg (20 tabs)',
      name_ar: 'باراسيتامول 500 مجم (20 قرص)',
      price_cents: 2500,
      rx: 0,
      on_hand: 50,
    },
    {
      sku: 'AMOX-250',
      name_en: 'Amoxicillin 250mg (12 caps)',
      name_ar: 'أموكسيسيلين 250 مجم (12 كبسولة)',
      price_cents: 6000,
      rx: 1,
      on_hand: 20,
    },
    {
      sku: 'VITC-1000',
      name_en: 'Vitamin C 1000mg (10 tabs)',
      name_ar: 'فيتامين سي 1000 مجم (10 أقراص)',
      price_cents: 1500,
      rx: 0,
      on_hand: 5,
    },
  ],
} as const;

export function openDatabase(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  resetDatabase(db);
  return db;
}

/** Drops everything and reseeds. This is the app's state reset hook. */
export function resetDatabase(db: DatabaseSync): void {
  db.exec(SCHEMA);
  const insertUser = db.prepare(
    'INSERT INTO users (username, password, role, display_name) VALUES (?, ?, ?, ?)',
  );
  for (const u of SEED.users) insertUser.run(u.username, u.password, u.role, u.display_name);
  const insertProduct = db.prepare(
    'INSERT INTO products (sku, name_en, name_ar, price_cents, rx, on_hand) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const p of SEED.products) {
    insertProduct.run(p.sku, p.name_en, p.name_ar, p.price_cents, p.rx, p.on_hand);
  }
}
