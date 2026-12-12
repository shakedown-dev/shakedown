import type { Brief } from '@shakedown-dev/spec';

export const TRIAGE_BRIEF: Brief = {
  id: 'triage',
  version: '1.0.0',
  title: 'Explain the Findings of the latest Run',
  goal: 'Help a person understand what broke and why: explain each Finding in plain words, name the likely cause in the code, merge Findings that are the same bug, and say if the rule-based severity is off by one level. Your notes are advisory; they never change whether the Run passed.',
  inputs: [],
  steps: [
    'Call `triage_context`. It returns every Finding and "Needs a look" item of the latest Run with its plain summary, rule-based severity, evidence excerpts and where to look.',
    'For a broken business rule (invariant) in a multi-user Day, call `bisect_invariant` with the Day to get the exact step after which the rule first broke, if the context does not show it yet.',
    'Read the code the context points at (`read_file`, or your own file access) until you can name the likely cause: a file and line, and what it does wrong under this sequence of steps.',
    'Submit one note per issue with `submit_triage`: an explanation a developer can act on, the likely cause, a severity adjustment of -1, 0 or +1 with a reason, and `duplicateOf` when two Findings are the same bug.',
  ],
  rules: [
    'Never say a Finding is not a bug because the code "intends" it: the expected value cites its source. Explain the disagreement instead.',
    'Adjust severity only with a concrete reason from the evidence (e.g. money is recorded wrong: +1; only a label is off: -1). Default 0.',
    'Do not change the app, the Day, the Script or any expected value while triaging.',
    '"Needs a look" items cite no source: say which side looks wrong (the app or the Day), and leave the decision to a human.',
  ],
  tools: ['triage_context', 'bisect_invariant', 'read_file', 'submit_triage'],
  output: {
    kind: 'TriageNotes',
    submitWith: 'submit_triage',
    example: `
notes:
  - ref: F1
    explanation: Checkout charges the price the cart was created with, but records the order with the current price.
    likelyCause: src/store.ts:142 reads cart.unitPriceCents for the charge and product.priceCents for the order total.
    severityAdjustment: 0
`,
  },
};
