# Shakedown

**Shakedown runs a realistic day of real users on any web app, the same way every time, and tells you what broke and how much it matters.**

> Status: **pre-alpha**. Nothing is published to npm yet. APIs, file formats and commands will change.

## What it does

Real software breaks when people use it *together*: a cashier sells an item while a stock manager receives a delivery, a buyer checks out while an admin edits the price. Shakedown runs several **Roles** through a realistic **Day** on the same shared state, deterministically, and checks business rules (stock never negative, ledgers balance) along the way.

AI helps write the scenarios and explain failures. **A deterministic engine runs them and decides pass/fail.** No LLM is ever in the run loop.

## Vocabulary

| Term | Meaning |
|---|---|
| **Product Map** | What Shakedown learned about your app: features, Roles, routes, data model, existing tests |
| **Role** | A kind of user (cashier, buyer, admin) with permissions and goals |
| **Day** | A scenario in plain language, reviewed and approved by a human |
| **Script** | A Day compiled into exact, replayable steps |
| **Shift** | One Role performing one Script |
| **Run** | A full execution: many Shifts against shared state |
| **Finding** | An issue, with evidence, severity and repro steps |
| **Test links** | For every step, the existing unit/integration/E2E tests that already cover it. No links = coverage gap |

## Quickstart

Coming soon. For now, from a clone:

```sh
pnpm install
pnpm build
pnpm shakedown validate examples/demo-pharmacy/shakedown
```

## Repository layout

```
apps/cli          the `shakedown` command
apps/studio       local web app (placeholder)
packages/*        spec, core, runner, invariants, report, and AI helper packages
examples/         demo apps with planted bugs
docs/             architecture decisions
```

## Safe use

Shakedown is for apps you build or own. By default it only targets localhost, private networks and hosts you list; public hosts must prove ownership first. It identifies itself with a clear user-agent, rate-limits itself, and stops (never bypasses) when it meets a CAPTCHA or bot challenge. See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Architecture decisions live in [docs/decisions.md](docs/decisions.md).

A hosted service is planned separately; this repository is the complete open-source core.

## License

[Apache-2.0](LICENSE) © Morad Labs
