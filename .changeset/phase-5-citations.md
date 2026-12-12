---
"@shakedown-dev/spec": minor
"@shakedown-dev/core": minor
"@shakedown-dev/planner": minor
"@shakedown-dev/cli": minor
---

Citations now survive reformatting. A `path:line` citation carries `quote`, the text it cites;
when the lines move (a formatter, an edit above), the citation is found again by its text and
the line number is only a hint. `validate` fails only when the cited text is really gone, and
`validate --fix-citations` moves the hints and anchors older citations without undoing an
approval. `submit_day` and `submit_invariant` anchor citations as they save them. `validate`
also checks invariant citations now.
