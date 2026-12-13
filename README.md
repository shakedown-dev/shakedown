# Shakedown

**Your coding agent ships the feature. Shakedown proves it works for real users, before you merge.**

Shakedown runs a realistic day of real users on your app, the same way every time, and tells you (and your agent) what broke and how much it matters.

> Status: **pre-alpha**. Nothing is published to npm yet. APIs, file formats and commands will change.

![Studio's live view: four Roles of a social app on one shift clock, a crowd of 50 followers, and two business rules turning red](docs/images/live-view.png)

*A creator, a moderator, a page admin and 50 followers on one shift clock. The moderator removes a reply while the followers are liking it, and two business rules break. The same thing happens on every run.*

![Studio's report page: the Findings with their severity and a plain-language summary](docs/images/report.png)

## What it does

Real software breaks when people use it *together*, whatever the app:

- **Shops and marketplaces:** a buyer checks out while the seller changes the price.
- **Social and community apps:** a creator posts, followers like and reply, and a moderator removes a reply mid-thread.
- **CRMs and SaaS:** a sales rep edits a deal while their manager reassigns it.
- **Back-office and ERP:** a cashier sells an item while the stock manager receives a delivery.

Shakedown works out the **Roles** in your app and writes a realistic **Day** for each, then runs them on the same shared state, deterministically, checking business rules (stock never negative, orders match payments) along the way.

AI helps write the scenarios and explain failures. **A deterministic engine runs them and decides pass/fail.** No LLM is ever in the run loop, and compiled Scripts can be exported as plain Playwright tests.

## Run modes

| Mode | Default when | Runs unapproved Days/Scripts? | Output |
|---|---|---|---|
| `draft` | on your machine, and for coding agents | yes | every result is labelled **draft** |
| `ci` | `CI=true` | no, unless `--allow-unapproved` (printed in the output) | normal |
| `signoff` | never by default (`--mode signoff`) | never | screenshots for every step |

A human approves Days and Scripts before they gate CI or a release; drafts run straight away so a first look costs nothing.

## Vocabulary

| Term | Meaning |
|---|---|
| **Product Map** | What Shakedown learned about your app: features, Roles, routes, data model, existing tests |
| **Role** | A kind of user (buyer, seller, creator, moderator, sales rep, cashier) with permissions and goals |
| **Day** | A scenario in plain language, reviewed and approved by a human |
| **Script** | A Day compiled into exact, replayable steps |
| **Shift** | One Role performing one Script |
| **Run** | A full execution: many Shifts against shared state |
| **Finding** | An issue, with evidence, severity and repro steps |
| **Test links** | For every step, the existing unit/integration/E2E tests that already cover it. No links = coverage gap |

## Quickstart

Not on npm yet. From a clone (Node 22.13+, pnpm 10):

```sh
pnpm install && pnpm build
pnpm --filter @shakedown-dev/drivers exec playwright install chromium

# Terminal 1: a social app with a planted multi-user bug
pnpm --filter @shakedown-dev/demo-social dev

# Terminal 2: watch it live, then read the report
cd examples/demo-social
node ../../apps/cli/dist/bin.js studio --open      # Live → pick the like wave → Run
node ../../apps/cli/dist/bin.js run                # or in the terminal (about 10 s, no AI)
```

With your coding agent: [docs/agents.md](docs/agents.md). In CI: [the GitHub Action](integrations/github-action/README.md).

## Repository layout

```
apps/cli          the `shakedown` command
apps/studio       local report, approvals and multi-window live view
packages/*        spec, core, runner, invariants, report, and AI helper packages
integrations/     coding-agent plugin and rules, GitHub Action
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
