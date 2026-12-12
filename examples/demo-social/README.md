# demo-social

A small social page for a pottery studio, for trying multi-user Runs with a crowd: a creator,
a crowd of followers, a page admin and a moderator. It has one planted collision bug (see
[PLANTED_BUGS.md](PLANTED_BUGS.md)). English only.

```sh
pnpm --filter @shakedown-dev/demo-social dev     # http://127.0.0.1:4330
```

Seeded accounts (synthetic): `creator1` / `demo-creator`, `admin1` / `demo-admin`,
`mod1` / `demo-mod`, and `follower1` … `follower60` / `demo-follower`.

`POST /__reset` restores the seed (on by default; `DEMO_SOCIAL_ALLOW_RESET=0` turns it off).
`GET /api/threads` and `GET /api/replies` are read-only JSON for Shakedown's invariants.

The `shakedown/` folder is what the recorded agent session produces
(`node packages/mcp/scripts/replay-session.mjs demo-social`). Run the collision:

```sh
node apps/cli/dist/bin.js run examples/demo-social/shakedown like-wave
```
