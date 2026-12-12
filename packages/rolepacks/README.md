# Role packs

A role pack tells the Planner what people who build a kind of app already know: its typical Roles, their normal and busy Days, the multi-user collisions that break it, and the business rules worth checking. Packs are **data files** in `packs/`; adding one needs no code.

v1: `ecommerce-marketplace`, `social-community`, `crm-saas`, `erp-backoffice`.

Discovery suggests packs from the words in your routes, entities and role ids (`suggestRolePacks`); the agent confirms them in the Product Map. A pack is a head start, never a fact about your app.

## Contributing a pack

1. Copy an existing file in `packs/` to `packs/<your-id>.yaml` (lower-case id, e.g. `booking-delivery`).
2. Fill in:
   - `signals`: words that appear in route paths, entity names and role ids of such apps. Singular, lower-case. Prefer specific words (`checkout`, `ledger`) over generic ones (`user`, `item`).
   - `roles`: at least two, each with goals and habits (habits are where bugs hide: the last item, a retry, an edit right after saving).
   - `days`: at least one `normal` and one `busy` Day; list edge cases under `edges`.
   - `collisions`: what goes wrong when two Roles act at once.
   - `rules`: business rules a probe could check (stock >= 0, totals match lines).
3. Keep it domain-true and neutral: no product names, no real companies, no personal data.
4. Run `pnpm --filter @shakedown-dev/rolepacks test`: every pack is validated, and Days and collisions must only use the pack's own roles.
5. Add a test in `test/packs.test.ts` showing the pack is suggested for a typical app of its kind.
