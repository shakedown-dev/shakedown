# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue. Use GitHub's private vulnerability reporting on
[shakedown-dev/shakedown](https://github.com/shakedown-dev/shakedown/security/advisories/new).
We aim to acknowledge reports within 3 working days.

**TODO: security contact email (to be added once the project domain is set up).**

Shakedown is pre-alpha; only the `main` branch is supported.

## Safe use guardrails

Shakedown drives real browsers, so it ships with guardrails that are part of the product, not tuning knobs:

- **Allowed targets by default:** `localhost`, loopback and private-network IP literals (10/8, 172.16/12, 192.168/16, link-local), `*.local`, `*.internal`, and hosts listed in `targets.allowedHosts`.
- **Public hosts need proof of ownership** before the first Run: either `https://<host>/.well-known/shakedown.txt` containing the project's verification token, or a DNS TXT record `shakedown-verification=<token>` on the host or a parent domain. Results are cached per host and rechecked periodically.
- **Polite by default:** per-host rate limiting shared across all Shifts in a Run (50 requests/s for your own loopback or private-network app, 10/s for verified public hosts), and a clear user-agent: `Shakedown/<version> (+https://github.com/shakedown-dev/shakedown)`.
- **No evasion, ever:** no CAPTCHA solving, bot-detection bypass or fingerprint spoofing. A CAPTCHA or bot challenge stops the Shift with a Finding.
- **No real credentials:** test accounts come from seed data or config; secrets are redacted from evidence.

Reports of ways to bypass these guardrails in the official tool are treated as security issues.
