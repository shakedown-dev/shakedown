# GitHub Action

Runs the Days a pull request can affect, in `ci` mode (approved files only), and keeps **one**
PR comment up to date: what ran and why, pass/fail, Findings with severity, a plain summary and
a clip of the failing step, UI changes with their healing path, "Needs a look" items and
approval changes. No hosted server; it uses the job's own token.

Lives in the monorepo until the final name; it moves to its own repository at launch (the
Marketplace needs `action.yml` at a repository root).

## Setup

Copy [`workflows/pr.yml`](workflows/pr.yml) to `.github/workflows/` in your app's repository.
For comments on pull requests from forks, also copy
[`workflows/pr-comment.yml`](workflows/pr-comment.yml).

| Input | Default | |
|---|---|---|
| `command` | `run` | `run` (job 1), `publish` (job 2), `baselines` (pushes to the default branch) |
| `spec-dir` | `shakedown` | the spec folder |
| `base` | `origin/<PR base>` | what the change is compared with |
| `prepare` | | how the base commit's app gets ready when baselines must be rebuilt, e.g. `npm ci` |
| `fail-on-ui-change` | `false` | fail the check when the only failures are UI changes |
| `allow-unapproved` | `false` | run files nobody approved (said in the comment) |
| `anthropic-api-key` | | optional: triage and healing in built-in mode |
| `embed-clips` | `auto` | `auto` embeds on public repositories, `never` always links |
| `embed-fork-clips` | `false` | host clips from fork PRs too |
| `retention-days` | `30` | how long clips stay on the assets branch |

## How it stays safe

- **Two jobs.** Job 1 runs your pull request's code (your app, `app.start`) with
  `contents: read` and nothing else. Job 2 never checks out or runs that code: it reads the
  bundle job 1 left (a Markdown file and GIFs) as data, and is the only job with
  `pull-requests: write` and `contents: write`.
- **Never `pull_request_target`.** Fork PRs run job 1 with GitHub's read-only token and no
  secrets. Their comment comes from the optional `workflow_run` companion, which runs in your
  repository's context but still only reads the bundle.
- **The bundle is untrusted input.** Job 2 finds the PR from the event, not the bundle;
  strips HTML except a few formatting tags; neutralizes `@mentions`; caps the size; accepts only
  GIF files of at most 5 MB, at most 12, with safe names; and links (not hosts) clips from forks
  unless `embed-fork-clips` is on.
- **Clips on public repositories** go to an orphan branch (`shakedown-assets`). Each publish
  writes one parentless commit with the files still inside the retention window, so the branch
  never accumulates history. Private repositories get links to the workflow artifact instead.
- **Baselines** for healing come from the default branch: the `baselines` job saves them to
  the Actions cache after a green run, and PRs restore the newest one. A PR can read the base
  branch's cache but can't write to it.
- **API key:** optional, used only in job 1 for built-in triage and healing, and GitHub never
  gives it to fork PRs. Healed Scripts appear in the comment as a diff (drafts until a human
  approves them); GitHub's suggested changes only work on lines the PR already changes.

## Trying it locally

`pnpm --filter @shakedown-dev/github-action test` runs both jobs on two pull requests against a
git repository made from `demo-marketplace` and a fake GitHub API: a PR that changes the
shipping fee gets one comment with the Finding and its clip; a PR that only renames a
`data-testid` updates the same comment to "UI changed" and passes.

To run it against a real throwaway repository: push the demo app with `workflows/pr.yml`, open
a PR that changes `SHIPPING_CENTS` in `src/pricing.ts`, then one that renames
`data-testid="checkout"` in `src/views.ts`.
