# Planted bugs and test coverage (answer key)

This file is the answer key for Shakedown's own checks. The machine-readable version used by
the eval is [eval/answer-key.yaml](eval/answer-key.yaml); keep both in sync with the code.

## Bug 1: buying all remaining stock is refused (single role)

| | |
|---|---|
| Role | buyer |
| Where | `src/store.ts`, `Store.canAdd` |
| Trigger | Add exactly the remaining stock of an item to the cart (3 x Clay mug, stock 3) |
| Expected | Added; cart subtotal 36.00, shipping 4.99, total 40.99; after checkout the mug shows 0 in stock |
| Actual | Refused with "Not enough stock. Only 3 left.": `qty < available` should be `qty <= available` |
| Severity | blocked-workflow |

Why existing tests miss it: the integration test adds one unit of an item with 10 in stock.

## Bug 2: a price change during checkout charges the old price (collision)

| | |
|---|---|
| Roles | buyer + seller, at the same time |
| Where | `src/store.ts`, `Store.checkout` (and the cart page's hidden `quote` field) |
| Trigger | The buyer has 2 Beeswax candles in the cart (cart page open, total 19.49). The seller raises the candle from 7.25 to 9.00. The buyer checks out without reloading. |
| Expected | The amount charged equals the order's recorded total |
| Actual | The payment is taken for the quoted 19.49 while the order records 22.99 at the new price |
| Caught by | Invariant `charged-equals-recorded` (`GET /api/orders`), in the multi-user Day `price-change-at-checkout` |
| Severity | data-corruption |

A single-role Run can't trigger it: without a price change between the cart and the checkout,
the quote always equals the total.

## Existing tests

| Test ref | Kind | Covers |
|---|---|---|
| `test/pricing.test.ts#subtotal adds price times quantity for every line` | unit | cart subtotal |
| `test/pricing.test.ts#shipping is 4.99 below 50.00` | unit | shipping below threshold |
| `test/pricing.test.ts#shipping is free from 50.00` | unit | free shipping |
| `test/pricing.test.ts#formatMoney and parseMoney round-trip cents` | unit | money formatting |
| `test/app.test.ts#login with valid credentials redirects to the role home` | integration | login |
| `test/app.test.ts#buyer adds one item and checks out` | integration | add 1 unit, checkout, stock decrement |
| `test/app.test.ts#seller changes a price` | integration | price change |
| `test/app.test.ts#admin suspends a listing` | integration | suspend |
| `test/app.test.ts#pages require login` | integration | auth redirect |

### Deliberately not covered (expected coverage gaps)

| Behaviour | Note |
|---|---|
| Adding all remaining stock of an item | Hides bug 1 |
| Removing an item from the cart (`POST /cart/remove`) | No test |
| Creating a listing (`POST /seller/listings`) | No test |
| Changing stock (`POST /seller/listings/:id/stock`) | No test |
| Orders page content (`GET /orders/:id`) | Only the redirect is tested |
