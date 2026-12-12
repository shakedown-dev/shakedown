# Contributing to Shakedown

Thanks for your interest. Shakedown is pre-alpha, so expect things to move.

## Setup

- Node.js 22.13+ (24 recommended, see `.nvmrc`)
- pnpm 10 (`npm i -g pnpm` or `corepack enable`)

```sh
pnpm install
pnpm build
pnpm test
pnpm lint
```

Runner tests need a Chromium build for Playwright:

```sh
pnpm --filter @shakedown-dev/drivers exec playwright install chromium
```

## Ground rules

1. **No LLM in the run loop.** `runner`, `invariants`, `report`, `core` and `spec` must never depend on `models` or any AI package. A test enforces this (`packages/core/test/boundaries.test.ts`).
2. **Determinism first.** If a change could make two runs of the same Script differ, it must be off by default.
3. **Safe use guardrails are not optional.** We will not accept CAPTCHA solving, bot-detection bypass, fingerprint spoofing, or ways to skip target verification.
4. **Vocabulary.** Use Role, Day, Script, Shift, Run, Finding in code, schemas and docs.
5. **Record decisions.** Architectural choices go in `docs/decisions.md`.

## Pull requests

- Keep PRs small and focused; one logical change per commit.
- Add or update tests.
- Run `pnpm lint && pnpm typecheck && pnpm test` before pushing.
- Add a changeset (`pnpm changeset`) for user-visible changes.

## License

By contributing you agree your contributions are licensed under Apache-2.0.
