# Planted bugs and test coverage (answer key)

This file is the answer key for Shakedown's own checks. The machine-readable version used by
the eval is [eval/answer-key.yaml](eval/answer-key.yaml); keep both in sync with the code.

## Bug 1: a reply removed during a like wave keeps getting likes (collision)

| | |
|---|---|
| Roles | page admin, a crowd of followers, moderator, creator, at the same time |
| Where | `src/store.ts`, `Store.likeReply` (it checks that the reply exists, not that it is still visible) |
| Trigger | The page admin pins the glaze post. Followers arrive and like the cobalt reply. Once likes start, a moderator removes that reply (it links a spam shop). Followers who arrive after the removal still like it. |
| Expected | A removed reply takes no more likes; the thread counter equals the likes on the post and its visible replies; no notifications point at a removed reply |
| Actual | Late likes are accepted: the thread counter goes up for likes nobody can see, and the reply's author is notified about a removed reply |
| Caught by | Invariants `thread-likes-match` (`GET /api/threads`, broken already at `reply-removed`) and `removed-reply-leftovers` (`GET /api/replies`), in the multi-user Day `like-wave` |
| Severity | data-corruption |

A single-role Run can't trigger it: followers alone never see a removal, and a moderator alone
removes a reply nobody is liking. `removeReply` itself is correct (its test passes).

## Existing tests

### Covered

| Behaviour | Test |
|---|---|
| Login redirects to the feed | `test/app.test.ts` "login with valid credentials redirects to the feed" |
| A like on a reply counts in the thread | `test/app.test.ts` "a like on a reply counts in the thread and notifies its author" |
| Removing a reply takes its likes out | `test/app.test.ts` "removing a reply takes its likes out of the thread" |
| Followers can't remove replies | `test/app.test.ts` "a follower may not remove replies" |

### Not covered (gaps Shakedown should report)

- Liking a post (and liking it twice)
- Pinning a post
- Anything with more than one user at a time
