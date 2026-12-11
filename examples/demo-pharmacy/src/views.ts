import type { Product, Receipt, Sale, User } from './db.js';
import { dir, type Lang, type MessageKey, t } from './i18n.js';
import { formatMoney } from './pricing.js';

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const esc = (s: string | number) => String(s).replace(/[&<>"']/g, (c) => ESC[c] ?? c);

const CSS = `
body{font-family:system-ui,"Segoe UI",Tahoma,sans-serif;margin:0;background:#f6f7f9;color:#1d2433}
header{display:flex;gap:1rem;align-items:center;padding:.75rem 1.25rem;background:#0f5c4d;color:#fff}
header a{color:#fff}
header .spacer{flex:1}
main{max-width:44rem;margin:1.5rem auto;padding:0 1rem}
form{display:grid;gap:.75rem;background:#fff;padding:1rem;border-radius:.5rem;border:1px solid #dde1e7}
label{display:grid;gap:.25rem}
input,select,button{font:inherit;padding:.45rem .6rem}
button{background:#0f5c4d;color:#fff;border:0;border-radius:.35rem;cursor:pointer}
table{width:100%;border-collapse:collapse;background:#fff}
th,td{padding:.5rem;border-bottom:1px solid #e6e8ec;text-align:start}
.error{background:#fde8e8;color:#8a1c1c;padding:.6rem;border-radius:.35rem}
.card{background:#fff;padding:1rem;border-radius:.5rem;border:1px solid #dde1e7}
`;

export interface PageContext {
  lang: Lang;
  user?: User | undefined;
  path: string;
}

function nav(ctx: PageContext): string {
  const { lang, user } = ctx;
  const links: string[] = [];
  if (user && (user.role === 'cashier' || user.role === 'pharmacist')) {
    links.push(`<a href="/sell" data-testid="nav-sell">${esc(t(lang, 'sell'))}</a>`);
  }
  if (user?.role === 'stock_manager') {
    links.push(`<a href="/receive" data-testid="nav-receive">${esc(t(lang, 'receive'))}</a>`);
  }
  if (user) links.push(`<a href="/stock" data-testid="nav-stock">${esc(t(lang, 'stock'))}</a>`);
  const other = lang === 'en' ? 'ar' : 'en';
  return `<header data-testid="app-header">
  <strong data-testid="app-name">${esc(t(lang, 'appName'))}</strong>
  ${links.join('\n  ')}
  <span class="spacer"></span>
  ${user ? `<span data-testid="current-user" data-role="${esc(user.role)}">${esc(user.display_name)}</span>` : ''}
  <a href="/lang/${other}?next=${encodeURIComponent(ctx.path)}" data-testid="lang-toggle" lang="${other}">${esc(t(lang, 'switchLang'))}</a>
  ${user ? `<form method="post" action="/logout" style="all:unset"><button data-testid="logout">${esc(t(lang, 'logout'))}</button></form>` : ''}
</header>`;
}

export function layout(ctx: PageContext, title: string, body: string): string {
  return `<!doctype html>
<html lang="${ctx.lang}" dir="${dir(ctx.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(t(ctx.lang, 'appName'))}</title>
<style>${CSS}</style>
</head>
<body>
${nav(ctx)}
<main data-testid="page" data-page="${esc(title)}">
${body}
</main>
</body>
</html>`;
}

const errorBox = (lang: Lang, key?: MessageKey) =>
  key ? `<p class="error" role="alert" data-testid="error-message">${esc(t(lang, key))}</p>` : '';

const productName = (lang: Lang, p: Product) => (lang === 'ar' ? p.name_ar : p.name_en);

export function loginPage(ctx: PageContext, error?: MessageKey): string {
  const { lang } = ctx;
  return layout(
    ctx,
    t(lang, 'login'),
    `<h1>${esc(t(lang, 'login'))}</h1>
${errorBox(lang, error)}
<form method="post" action="/login" data-testid="login-form">
  <label>${esc(t(lang, 'username'))}<input name="username" autocomplete="username" data-testid="login-username" required></label>
  <label>${esc(t(lang, 'password'))}<input name="password" type="password" autocomplete="current-password" data-testid="login-password" required></label>
  <button type="submit" data-testid="login-submit">${esc(t(lang, 'login'))}</button>
</form>`,
  );
}

export function sellPage(ctx: PageContext, products: Product[], error?: MessageKey): string {
  const { lang } = ctx;
  const options = products
    .map(
      (p) =>
        `<option value="${esc(p.sku)}">${esc(productName(lang, p))}${p.rx ? ` (${esc(t(lang, 'rx'))})` : ''} · ${formatMoney(p.price_cents)}</option>`,
    )
    .join('');
  return layout(
    ctx,
    t(lang, 'sell'),
    `<h1>${esc(t(lang, 'sell'))}</h1>
${errorBox(lang, error)}
<form method="post" action="/sell" data-testid="sell-form">
  <label>${esc(t(lang, 'product'))}<select name="sku" data-testid="sell-product">${options}</select></label>
  <label>${esc(t(lang, 'quantity'))}<input name="qty" type="number" min="1" step="1" value="1" data-testid="sell-qty" required></label>
  <button type="submit" data-testid="sell-submit">${esc(t(lang, 'sellSubmit'))}</button>
</form>`,
  );
}

export function salePage(ctx: PageContext, sale: Sale, product: Product): string {
  const { lang } = ctx;
  return layout(
    ctx,
    t(lang, 'saleDone'),
    `<h1 data-testid="sale-heading">${esc(t(lang, 'saleDone'))}</h1>
<div class="card" data-testid="sale-card" data-sale-id="${sale.id}">
  <p>${esc(t(lang, 'product'))}: <span data-testid="sale-product" data-sku="${esc(product.sku)}">${esc(productName(lang, product))}</span></p>
  <p>${esc(t(lang, 'quantity'))}: <span data-testid="sale-qty">${sale.qty}</span></p>
  <p>${esc(t(lang, 'discount'))}: <span data-testid="sale-discount">${formatMoney(sale.discount_cents)}</span> ${esc(t(lang, 'currency'))}</p>
  <p>${esc(t(lang, 'total'))}: <strong data-testid="sale-total">${formatMoney(sale.total_cents)}</strong> <span data-testid="sale-currency">${esc(t(lang, 'currency'))}</span></p>
</div>
<p><a href="/sell" data-testid="sale-new">${esc(t(lang, 'newSale'))}</a></p>`,
  );
}

export function stockPage(ctx: PageContext, products: Product[]): string {
  const { lang } = ctx;
  const rows = products
    .map(
      (p) => `<tr data-testid="stock-row-${esc(p.sku)}">
  <td data-testid="stock-sku-${esc(p.sku)}">${esc(p.sku)}</td>
  <td data-testid="stock-name-${esc(p.sku)}">${esc(productName(lang, p))}</td>
  <td data-testid="stock-price-${esc(p.sku)}">${formatMoney(p.price_cents)}</td>
  <td data-testid="stock-qty-${esc(p.sku)}">${p.on_hand}</td>
</tr>`,
    )
    .join('\n');
  return layout(
    ctx,
    t(lang, 'stock'),
    `<h1>${esc(t(lang, 'stock'))}</h1>
<table data-testid="stock-table">
<thead><tr><th>${esc(t(lang, 'sku'))}</th><th>${esc(t(lang, 'product'))}</th><th>${esc(t(lang, 'price'))}</th><th>${esc(t(lang, 'onHand'))}</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`,
  );
}

export function receivePage(ctx: PageContext, products: Product[], error?: MessageKey): string {
  const { lang } = ctx;
  const options = products
    .map((p) => `<option value="${esc(p.sku)}">${esc(productName(lang, p))}</option>`)
    .join('');
  return layout(
    ctx,
    t(lang, 'receive'),
    `<h1>${esc(t(lang, 'receive'))}</h1>
${errorBox(lang, error)}
<form method="post" action="/receipts" data-testid="receive-form">
  <label>${esc(t(lang, 'supplier'))}<input name="supplier" data-testid="receive-supplier" required></label>
  <label>${esc(t(lang, 'product'))}<select name="sku" data-testid="receive-product">${options}</select></label>
  <label>${esc(t(lang, 'expectedQty'))}<input name="expected" type="number" min="1" step="1" data-testid="receive-expected-qty" required></label>
  <button type="submit" data-testid="receive-open">${esc(t(lang, 'openReceipt'))}</button>
</form>`,
  );
}

export function receiptPage(
  ctx: PageContext,
  receipt: Receipt,
  product: Product,
  error?: MessageKey,
): string {
  const { lang } = ctx;
  const status = t(lang, receipt.status === 'open' ? 'statusOpen' : 'statusConfirmed');
  const confirmForm =
    receipt.status === 'open'
      ? `<form method="post" action="/receipts/${receipt.id}/confirm" data-testid="receipt-confirm-form">
  <label>${esc(t(lang, 'receivedQty'))}<input name="received" type="number" min="0" step="1" value="${receipt.expected_qty}" data-testid="receipt-received-qty" required></label>
  <button type="submit" data-testid="receipt-confirm">${esc(t(lang, 'confirmReceipt'))}</button>
</form>`
      : `<p>${esc(t(lang, 'receivedQty'))}: <span data-testid="receipt-received">${receipt.received_qty ?? 0}</span></p>`;
  return layout(
    ctx,
    t(lang, 'receipt'),
    `<h1>${esc(t(lang, 'receipt'))} #<span data-testid="receipt-id">${receipt.id}</span></h1>
${errorBox(lang, error)}
<div class="card" data-testid="receipt-card">
  <p>${esc(t(lang, 'supplier'))}: <span data-testid="receipt-supplier">${esc(receipt.supplier)}</span></p>
  <p>${esc(t(lang, 'product'))}: <span data-testid="receipt-product" data-sku="${esc(product.sku)}">${esc(productName(lang, product))}</span></p>
  <p>${esc(t(lang, 'expectedQty'))}: <span data-testid="receipt-expected">${receipt.expected_qty}</span></p>
  <p>${esc(t(lang, 'status'))}: <span data-testid="receipt-status" data-status="${receipt.status}">${esc(status)}</span></p>
</div>
${confirmForm}`,
  );
}

export function forbiddenPage(ctx: PageContext): string {
  return layout(
    ctx,
    '403',
    `<p class="error" data-testid="forbidden">${esc(t(ctx.lang, 'forbidden'))}</p>`,
  );
}
