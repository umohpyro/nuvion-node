# Changelog

All notable changes are listed here. The project follows [semantic versioning](https://semver.org).

## 0.4.0 - 2026-12-24

- Add cards, the card funding account (beta) and business categories.
- Add `accounts.delete`, `counterparties.deactivate`, `counterparties.paymentDetails`, `entities.onboardingProgress`, `entities.submitForReview` and `webhooks.test`.
- Fix: the parameters of `documents.upload`. `description` is required (Nuvion answers 422 without it) and `key` is optional.
- Uploading a document and answering a request for information with it have now been run against the sandbox.

## 0.3.1 - 2026-12-24

- Fix: the type of `documents.upload`. The answer holds the file under `document`, so its id is `document.id`. The old type offered a top-level `id`, which the answer does not have.

## 0.3.0 - 2026-12-24

- Zelle and Alipay payouts: the `wallet-transfer` payment type and payment method.
- Requests for information: list, get and respond.
- KYC document upload (`POST /documents`), which answering a document request needs.

## 0.2.0 - 2026-12-08

- `transfers.send`: sends a transfer at most once and finds out what happened when the answer is lost. On no answer, a timeout, a 429 or a 5xx it sends again with the same `unique_reference` (up to 3 times, with backoff); on a 409 it returns the transfer that already has that reference. Tested in the sandbox with an answer thrown away after Nuvion acted: one transfer, returned to the caller.
- `TransferOutcomeUnknownError` when Nuvion could not be reached and the reference is not found, and `TransferReferenceConflictError` when a reference is reused for a different payment.
- The README no longer says the package is unpublished.
- Published from GitHub Actions with npm provenance.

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
