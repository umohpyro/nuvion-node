# Changelog

All notable changes are listed here. The project follows [semantic versioning](https://semver.org).

## 0.1.0 - 2026-12-08

First release.

- Client for the Nuvion sandbox and production, with secret keys only, an explicit environment with no default, an optional API version, and a `NuvionApiError` that carries the status, Nuvion's `type`, `message`, `validations` and request id.
- Reads retry on 408, 429, 5xx and network failures with backoff and jitter, honouring `Retry-After`; writes are sent once, so a transfer or funding session is never sent twice by the SDK.
- Accounts, account details, counterparties, payment details, FX quotes, transfers (bank, mobile money, stablecoin and book), funding sessions, entities, bank codes and webhook endpoints with their logs, with `all()` to walk every page.
- Webhook verification over the raw body with `node:crypto` and `timingSafeEqual`, a timestamp tolerance, and `retrieveEventRecord` to act on Nuvion's own record rather than the event body. Tested with real signed sandbox deliveries.
- Amounts must be integers in the smallest unit, anywhere in a request body, and are checked before anything is sent.
- ESM and CommonJS builds with type declarations, no runtime dependencies, Node.js 20 or later.
- Run against the Nuvion sandbox, except the Interac funding session and production.
- MIT licence.
