# Change-aware selection: sample diffs

`run --affected` (terminal) and `run_affected` (MCP) run only the Days and Scripts a change can
affect, and say why (decision D41). These samples on `examples/demo-marketplace` are checked by
`packages/select/test/select.test.ts` against real git diffs.

| # | Change | Picked | Why (as printed) |
|---|---|---|---|
| 1 | `src/pricing.ts`: `FREE_SHIPPING_FROM_CENTS` 5000 → 6000 | buyer-normal, buyer-busy, price-change-at-checkout | `pricing.ts → FREE_SHIPPING_FROM_CENTS → shipping (store.ts) → cartView (app.ts) → GET /cart` |
| 2 | `src/store.ts`: `canAdd` returns `qty <= available` | buyer-normal, buyer-busy, price-change-at-checkout | `store.ts → canAdd → addToCart (app.ts) → POST /cart/add` |
| 3 | `src/views.ts`: test id `suspend-${sku}` → `suspend-btn-${sku}` | admin-normal, admin-busy | `element [data-testid="suspend-BOARD-WALNUT"] it uses changed` |
| 4 | `src/store.ts`: the SQL in `setPrice` | seller-normal, price-change-at-checkout (both Roles) | `store.ts → setPrice (app.ts) → POST /seller/listings/:id/price`; `multi-user Day: all 2 Roles (buyer, seller) re-run together` |
| 4b | `src/app.ts`: how `/checkout` reads the quote (buyer side only) | buyer Days, price-change-at-checkout (the seller's Script too) | `POST /checkout`; multi-user Day |
| 5a | `README.md` and `test/pricing.test.ts` | nothing | documentation no expectation cites; a test file (tests do not change the app) |
| 5b | `package.json` | everything | dependencies or build settings changed |
| – | `shakedown/days/seller-busy.yaml` | seller-busy | its Day file changed |
| – | a new `src/orphan.ts` nothing uses | everything | changed code that no route, Script element or citation leads to |

## How it decides

1. **Spec files**: a changed Day or Script selects itself; the project file selects everything.
2. **Dependencies and build settings** (lockfiles, `package.json`, `tsconfig`, Docker files):
   everything.
3. **Tests and docs** never change the app: ignored, unless an expectation cites the doc.
4. **Code**: changed lines are followed to route handlers. A changed line inside a route's
   handler block (Product Map `source`, or the route's registration found in the code) selects
   that route. Otherwise the enclosing function, method or top-level constant is found, and its
   uses are followed (up to six hops, skipping comments and import lines) until they reach route
   handlers. Routes select the Day steps that list them and the Scripts that open them.
5. **Test ids** in changed lines (including prefixes like `suspend-${...}`) select the Scripts
   that target them.
6. **Citations**: a Day whose expectation cites the changed lines (±2) is selected.
7. **Multi-user Days** (several Roles and a timeline, D51): once any step's route is reached, the
   whole Day and every Role's Script re-run, even when the other Roles' flows did not change.
8. **When unsure, include**: changed lines outside any function fall back to every route whose
   handler file imports the file; code no route can be traced to, markup, styles and unknown
   file types select everything, listed under "unsure".
