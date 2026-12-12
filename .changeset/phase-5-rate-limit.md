---
"@shakedown-dev/spec": minor
"@shakedown-dev/core": minor
"@shakedown-dev/runner": patch
---

The default rate limit is now 50 requests per second for your own app (loopback,
private-network, `*.local` and `*.internal` hosts) and stays 10 per second for verified public
hosts. `rateLimit` in the project file still sets one limit for every host.
