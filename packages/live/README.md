# @shakedown-dev/live

The live view's model (decision D53): `attachLive(source)` turns a Run's read-only events into
what Studio's multi-window view shows. One panel per Role, a summary per crowd, a shared
timeline with sync points, invariant states, and Findings. It takes a `RunEventSource` (which
cannot emit) and nothing else, so watching never changes a Run;
`test/same-result.test.ts` checks that.
