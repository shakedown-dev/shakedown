# @shakedown-dev/spec

The file formats Shakedown reads, as Zod schemas with JSON Schema export.

- **Kinds:** `Project` (shakedown.yaml), `ProductMap`, `Role`, `Day`, `Script`, `Invariant`.
- **Review fields:** `Day` and `Script` have `status: draft | approved | rejected`, plus `approvedBy` and `approvedAt` (required once approved).
- **Test links:** each Day step (and optionally a Script step) has `testLinks: [{ kind, ref, source, confidence }]`. An empty list is a coverage gap. Script steps inherit links from the Day step named in `dayStep`.
- **Parser:** `parseSpec(text, file)` returns issues with file, line, column and field path. `loadSpecProject(dir)` validates a whole folder and cross-file references.
- **JSON Schema:** `pnpm build` writes `schema/*.schema.json`.

This package has no AI dependencies and never will.
