# @shakedown-dev/perception

Token-efficient views of any screen, for AI-side packages and the MCP tools only. The Runner never uses it (enforced by the boundary test).

The ladder, cheapest first:

1. `look()`: compact interactive view with short refs (`e12 button "Pay" #pay`), containers indented, select options inline with their values.
2. `changes()`: only what changed since the last view, matched by identity rather than ref.
3. `query({ text, role, testid })`: matching lines only, including plain text.
4. `crop(ref)`: one element as a small JPEG.
5. `screenshot()`: the visible screen, downscaled. Last resort.

`target(ref)` turns a ref into a stable Script target (test id, else a unique role + name), never text-only. Only the latest view is kept.

It reads the driver-neutral `UiNode` tree, so mobile and desktop drivers plug in unchanged. Budgets (estimated tokens = characters / 4) are asserted in tests on the demo pages.
