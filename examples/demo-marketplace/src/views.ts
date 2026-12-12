import type { Listing, Order, OrderLine, User } from './db.js';
import { formatMoney } from './pricing.js';
import type { StoreError } from './store.js';

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const esc = (s: string | number) => String(s).replace(/[&<>"']/g, (c) => ESC[c] ?? c);

const MESSAGES: Record<StoreError, string> = {
  invalidLogin: 'Wrong username or password.',
  invalidQty: 'Enter a whole number of 1 or more.',
  notEnoughStock: 'Not enough stock.',
  unavailable: 'This item is not available.',
  emptyCart: 'Your cart is empty.',
  invalidPrice: 'Enter a price above 0.00 with at most two decimals.',
  duplicateSku: 'That SKU is already listed.',
  notYours: 'You can only change your own listings.',
};

const CSS = `
body{font-family:system-ui,sans-serif;margin:0;background:#fafaf7;color:#222}
header{display:flex;gap:1rem;align-items:center;padding:.75rem 1.25rem;background:#3b3a6b;color:#fff}
header a{color:#fff}header .spacer{flex:1}
main{max-width:48rem;margin:1.5rem auto;padding:0 1rem}
table{width:100%;border-collapse:collapse;background:#fff}th,td{padding:.45rem;border-bottom:1px solid #e5e5e0;text-align:start}
form.inline{display:inline-flex;gap:.4rem}input,button{font:inherit;padding:.35rem .5rem}
input[type=number]{width:4.5rem}button{background:#3b3a6b;color:#fff;border:0;border-radius:.3rem}
.error{background:#fde8e8;color:#8a1c1c;padding:.6rem;border-radius:.35rem}.notice{background:#e8f6ec;padding:.6rem}
.card{background:#fff;padding:1rem;border:1px solid #e5e5e0;border-radius:.5rem}
`;

export interface PageContext {
  user?: User | undefined;
}

function nav(user?: User): string {
  const links: string[] = [];
  if (user?.role === 'buyer')
    links.push(
      '<a href="/shop" data-testid="nav-shop">Shop</a>',
      '<a href="/cart" data-testid="nav-cart">Cart</a>',
    );
  if (user?.role === 'seller')
    links.push('<a href="/seller/listings" data-testid="nav-seller">My listings</a>');
  if (user?.role === 'admin')
    links.push('<a href="/admin/listings" data-testid="nav-admin">Listings</a>');
  return `<header data-testid="app-header">
  <strong data-testid="app-name">Makers Market</strong>
  ${links.join('\n  ')}
  <span class="spacer"></span>
  ${
    user
      ? `<span data-testid="current-user" data-role="${esc(user.role)}">${esc(user.display_name)}</span>
  <form method="post" action="/logout" style="all:unset"><button data-testid="logout">Log out</button></form>`
      : ''
  }
</header>`;
}

export function layout(ctx: PageContext, title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${esc(title)} · Makers Market</title><style>${CSS}</style><link rel="icon" href="data:,"></head>
<body>
${nav(ctx.user)}
<main data-testid="page">
${body}
</main>
</body>
</html>`;
}

const errorBox = (error?: StoreError, extra = '') =>
  error
    ? `<p class="error" role="alert" data-testid="error-message">${esc(MESSAGES[error])}${extra}</p>`
    : '';

export function loginPage(error?: StoreError): string {
  return layout(
    {},
    'Log in',
    `<h1>Log in</h1>
${errorBox(error)}
<form method="post" action="/login" data-testid="login-form">
  <label>Username <input name="username" autocomplete="username" data-testid="login-username" required></label>
  <label>Password <input name="password" type="password" autocomplete="current-password" data-testid="login-password" required></label>
  <button type="submit" data-testid="login-submit">Log in</button>
</form>`,
  );
}

export function shopPage(
  ctx: PageContext,
  listings: Listing[],
  error?: StoreError,
  left?: number,
): string {
  const rows = listings
    .map(
      (l) => `<tr data-testid="listing-row-${esc(l.sku)}">
  <td data-testid="listing-title-${esc(l.sku)}">${esc(l.title)}</td>
  <td data-testid="listing-price-${esc(l.sku)}">${formatMoney(l.price_cents)}</td>
  <td data-testid="listing-stock-${esc(l.sku)}">${l.stock}</td>
  <td><form class="inline" method="post" action="/cart/add">
    <input type="hidden" name="listing" value="${l.id}">
    <label>Quantity for ${esc(l.title)} <input name="qty" type="number" min="1" value="1" data-testid="qty-${esc(l.sku)}"></label>
    <button data-testid="add-${esc(l.sku)}" ${l.stock === 0 ? 'disabled' : ''}>Add ${esc(l.title)}</button>
  </form></td>
</tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    'Shop',
    `<h1>Shop</h1>
${errorBox(error, left !== undefined ? ` Only ${left} left.` : '')}
<table data-testid="listings"><thead><tr><th>Item</th><th>Price</th><th>In stock</th><th></th></tr></thead>
<tbody>${rows}</tbody></table>`,
  );
}

export function cartPage(
  ctx: PageContext,
  view: {
    lines: Array<{ listing: Listing; qty: number; lineCents: number }>;
    subtotalCents: number;
    shippingCents: number;
    totalCents: number;
  },
  notice?: string,
  error?: StoreError,
): string {
  const rows = view.lines
    .map(
      (l) => `<tr data-testid="cart-line-${esc(l.listing.sku)}">
  <td>${esc(l.listing.title)}</td>
  <td data-testid="cart-qty-${esc(l.listing.sku)}">${l.qty}</td>
  <td data-testid="cart-line-total-${esc(l.listing.sku)}">${formatMoney(l.lineCents)}</td>
  <td><form class="inline" method="post" action="/cart/remove"><input type="hidden" name="listing" value="${l.listing.id}"><button data-testid="remove-${esc(l.listing.sku)}">Remove ${esc(l.listing.title)}</button></form></td>
</tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    'Cart',
    `<h1>Cart</h1>
${notice ? `<p class="notice" role="status" data-testid="cart-notice">${esc(notice)}</p>` : ''}
${errorBox(error)}
<table data-testid="cart"><tbody>${rows}</tbody></table>
<p>Subtotal: <span data-testid="cart-subtotal">${formatMoney(view.subtotalCents)}</span></p>
<p>Shipping: <span data-testid="cart-shipping">${formatMoney(view.shippingCents)}</span></p>
<p>Total: <strong data-testid="cart-total">${formatMoney(view.totalCents)}</strong></p>
<form method="post" action="/checkout"><input type="hidden" name="quote" value="${view.totalCents}"><button data-testid="checkout" ${view.lines.length ? '' : 'disabled'}>Check out</button></form>
<p><a href="/shop" data-testid="continue-shopping">Continue shopping</a></p>`,
  );
}

export function orderPage(
  ctx: PageContext,
  order: Order,
  lines: Array<OrderLine & { sku: string; title: string }>,
): string {
  const rows = lines
    .map(
      (l) =>
        `<tr data-testid="order-line-${esc(l.sku)}"><td>${esc(l.title)}</td><td data-testid="order-qty-${esc(l.sku)}">${l.qty}</td><td>${formatMoney(l.unit_price_cents * l.qty)}</td></tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    'Order placed',
    `<h1 data-testid="order-heading">Order placed</h1>
<div class="card" data-testid="order-card">
  <p>Order <span data-testid="order-id">#${order.id}</span></p>
  <table><tbody>${rows}</tbody></table>
  <p>Subtotal: <span data-testid="order-subtotal">${formatMoney(order.subtotal_cents)}</span></p>
  <p>Shipping: <span data-testid="order-shipping">${formatMoney(order.shipping_cents)}</span></p>
  <p>Total: <strong data-testid="order-total">${formatMoney(order.total_cents)}</strong></p>
</div>
<p><a href="/shop" data-testid="back-to-shop">Back to the shop</a></p>`,
  );
}

export function sellerPage(
  ctx: PageContext,
  listings: Listing[],
  error?: StoreError,
  notice?: string,
): string {
  const rows = listings
    .map(
      (l) => `<tr data-testid="seller-row-${esc(l.sku)}">
  <td>${esc(l.title)}</td>
  <td data-testid="seller-price-${esc(l.sku)}">${formatMoney(l.price_cents)}</td>
  <td data-testid="seller-stock-${esc(l.sku)}">${l.stock}</td>
  <td data-testid="seller-status-${esc(l.sku)}">${l.status}</td>
  <td><form class="inline" method="post" action="/seller/listings/${l.id}/price">
    <label>New price for ${esc(l.title)} <input name="price" data-testid="price-${esc(l.sku)}" value="${formatMoney(l.price_cents)}"></label>
    <button data-testid="save-price-${esc(l.sku)}">Save price</button></form>
  <form class="inline" method="post" action="/seller/listings/${l.id}/stock">
    <label>Stock for ${esc(l.title)} <input name="stock" type="number" min="0" data-testid="stock-${esc(l.sku)}" value="${l.stock}"></label>
    <button data-testid="save-stock-${esc(l.sku)}">Save stock</button></form></td>
</tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    'My listings',
    `<h1>My listings</h1>
${notice ? `<p class="notice" role="status" data-testid="seller-notice">${esc(notice)}</p>` : ''}
${errorBox(error)}
<table data-testid="seller-listings"><tbody>${rows}</tbody></table>
<h2>New listing</h2>
<form method="post" action="/seller/listings" data-testid="new-listing-form">
  <label>SKU <input name="sku" data-testid="new-sku" required></label>
  <label>Title <input name="title" data-testid="new-title" required></label>
  <label>Price <input name="price" data-testid="new-price" required></label>
  <label>Stock <input name="stock" type="number" min="0" data-testid="new-stock" required></label>
  <button data-testid="new-submit">Create listing</button>
</form>`,
  );
}

export function adminPage(ctx: PageContext, listings: Listing[], notice?: string): string {
  const rows = listings
    .map(
      (l) => `<tr data-testid="admin-row-${esc(l.sku)}">
  <td>${esc(l.title)}</td><td data-testid="admin-status-${esc(l.sku)}">${l.status}</td>
  <td>${l.status === 'active' ? `<form method="post" action="/admin/listings/${l.id}/suspend"><button data-testid="suspend-${esc(l.sku)}">Suspend ${esc(l.title)}</button></form>` : ''}</td>
</tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    'Listings',
    `<h1>Listings</h1>
${notice ? `<p class="notice" role="status" data-testid="admin-notice">${esc(notice)}</p>` : ''}
<table data-testid="admin-listings"><tbody>${rows}</tbody></table>`,
  );
}

export function forbiddenPage(ctx: PageContext): string {
  return layout(
    ctx,
    'Not allowed',
    '<h1 data-testid="forbidden">You are not allowed to do that.</h1>',
  );
}
