# Planted bugs and test coverage (answer key)

This file is the answer key for Shakedown's own checks: bug detection, test links and
coverage-gap detection are measured against it. The machine-readable version used by the eval
is [eval/answer-key.yaml](eval/answer-key.yaml). Keep both in sync with the code and tests.

## Bug 1: bulk discount applied twice (single role)

| | |
|---|---|
| Role | cashier (or pharmacist) |
| Where | `src/store.ts`, `Store.sell` |
| Trigger | Sell 10 or more units of any product |
| Expected | 10 x PARA-500 at 25.00 = 250.00, minus 10% = **225.00** |
| Actual | **200.00**: `lineTotal()` already subtracts the bulk discount, and `sell()` subtracts it again |
| Caught by | `shakedown/scripts/cashier-bulk-sale.yaml`, step `total-is-right` |
| Severity | wrong-value |

Why existing tests miss it: `lineTotal` and `bulkDiscount` are each correct and unit-tested.
The integration test only sells 1 unit, so the composition in `sell()` is never exercised
with 10+ units.

## Bug 2: stock goes negative when a sale happens during stock receipt (collision)

| | |
|---|---|
| Roles | stock_manager + cashier, at the same time |
| Where | `src/store.ts`, `Store.availableToSell` |
| Trigger | Stock manager opens a receipt for VITC-1000 (5 on hand) expecting 20. Before it is confirmed, the cashier sells 10 VITC-1000. Then the delivery is confirmed short (3 received). |
| Expected | The sale is refused: only 5 are physically on hand |
| Actual | The sale is accepted because units on open receipts count as sellable. On hand becomes **-5**, then **-2** after the short delivery is confirmed |
| Caught by | Invariant `stock-non-negative` (Phase 2, multi-role Run with sync points) |
| Severity | data-corruption |

A single-role Run can't trigger it: without an open receipt, `availableToSell` equals
`on_hand`, and overselling is correctly refused.

## Existing tests

### Covered

| Test ref | Kind | Covers |
|---|---|---|
| `test/pricing.test.ts#lineTotal is price times quantity below 10 units` | unit | line price, under 10 units |
| `test/pricing.test.ts#lineTotal applies 10% bulk discount from 10 units` | unit | `lineTotal` alone, with discount |
| `test/pricing.test.ts#bulkDiscount is zero below the threshold` | unit | discount threshold |
| `test/pricing.test.ts#formatMoney renders cents with two decimals` | unit | money formatting |
| `test/i18n.test.ts#Arabic is right-to-left and English is left-to-right` | unit | `dir()` helper |
| `test/i18n.test.ts#unknown languages fall back to English` | unit | language parsing |
| `test/app.test.ts#login with valid credentials redirects to the role home` | integration | login, role home |
| `test/app.test.ts#login with a wrong password is rejected` | integration | login failure |
| `test/app.test.ts#cashier sells one unit and stock goes down` | integration | sell 1 unit, stock decrement |
| `test/app.test.ts#cashier cannot sell a prescription item` | integration | Rx permission |
| `test/app.test.ts#stock view lists every product` | integration | stock page |
| `test/app.test.ts#pages require login` | integration | auth redirect |

### Deliberately not covered (expected coverage gaps)

| Behaviour | Note |
|---|---|
| Selling 10+ units through `POST /sell` | Hides bug 1 |
| Opening a delivery receipt (`POST /receipts`) | No test |
| Confirming a delivery, incl. short delivery (`POST /receipts/:id/confirm`) | No test |
| Selling while a receipt is open | Hides bug 2 |
| A pharmacist selling a prescription item | Only the cashier's refusal is tested |
| Selling all remaining units of a product | No test |
| Language toggle route (`/lang/:code`) and RTL rendering of pages | Only the `dir()` helper is tested |
| Stock manager is refused on `/sell` (403) | No test |
| State reset hook (`POST /__reset`) | No test |
| Logout | No test |

### Expected test links for the example Days

| Day step | Expected links | Gap? |
|---|---|---|
| `normal-morning/cashier-login` | `app.test.ts#login with valid credentials redirects to the role home` | no |
| `normal-morning/small-sale` | `app.test.ts#cashier sells one unit and stock goes down`, `pricing.test.ts#lineTotal is price times quantity below 10 units` | no |
| `normal-morning/bulk-sale` | `pricing.test.ts#lineTotal applies 10% bulk discount from 10 units` (partial: unit only) | partial |
| `normal-morning/check-stock` | `app.test.ts#stock view lists every product` | no |
| `normal-morning/receive-delivery` | none | **yes** |
| `busy-evening/*` | none | **yes** |
