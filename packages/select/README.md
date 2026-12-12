# select

Change-aware selection: from a git diff (working tree or a base ref), pick the Days and Scripts
a change can affect, and say why. Deterministic; when unsure it includes more, never less.

It follows changed lines to route handlers (Product Map sources, or route registrations found
in the code), through the functions that use them; matches test ids in changed lines against
Script targets; and checks which Day expectations cite the changed lines or files. See
`docs/decisions.md` D41.
