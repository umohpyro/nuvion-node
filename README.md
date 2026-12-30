# Nuvion for Node.js and TypeScript

> **Status: 0.4.0, on npm.** Every call below is unit tested; the calls up to 0.3 have been run against the Nuvion sandbox, except the Interac funding session and the production environment (see [Not yet tested](#not-yet-tested)). It is an **unofficial** project and is not endorsed by Nuvion. A request for information has been answered with an uploaded document; answering with `response_fields` or `cannot_respond` has not been run. New in 0.4.0 and not yet run: creating or updating a card funding account, and a submission for review that succeeds.

Typed Node.js and TypeScript client for the Nuvion API. It covers the same API as the other Nuvion SDKs, with the conventions of TypeScript developers.

## Package

- **Name:** [`@umohpyro/nuvion`](https://www.npmjs.com/package/@umohpyro/nuvion) on npm
- **Runtime:** Node.js 20 or later. It is built on the platform `fetch` and `node:crypto`, so it has no runtime dependencies. Bun and Deno provide both and should work, but are not tested.
- **Builds:** ESM and CommonJS, each with type declarations.
- **Install:** `npm install @umohpyro/nuvion`

## Use

```ts
import { Nuvion } from "@umohpyro/nuvion";

const nuvion = new Nuvion({
  apiKey: process.env.NUVION_API_KEY!, // a secret key; a publishable key is refused before anything is sent
  environment: "sandbox",              // required: "sandbox" or "production"
});

const { account } = await nuvion.accounts.get(accountId);
console.log(account.currency, account.balance.available); // integer, smallest unit: 1050 is 10.50

const quote = await nuvion.fxQuotes.create({
  account_id: accountId, from_currency: "GBP", to_currency: "EUR", amount_from: 1000,
});
console.log(quote.rate, quote.amount_to, new Date(quote.quote.expires_at));
```

Each method returns the response's `data`. A list returns one page, with the records under `data` and the cursors under `meta.pagination`; `all()` walks every page:

```ts
// Inflows of the last 7 days, newest first, fetched page by page as the loop asks for them.
const since = Date.now() - 7 * 86_400_000;
for await (const inflow of nuvion.transfers.all({ type: "inflow", limit: 100 })) {
  if (inflow.created < since) break;
  console.log(inflow.id, inflow.amount, inflow.currency, inflow.status);
}
```

### Sending money

Send money with `transfers.send`. It pays at most once and finds out what happened when the answer is lost. Its `unique_reference` is what makes that safe: make one per payment, save it before you send, and never change it for the same payment.

```ts
import { TransferOutcomeUnknownError } from "@umohpyro/nuvion";

const reference = `refund-${orderId}`; // saved with the order before sending

try {
  const transfer = await nuvion.transfers.send({
    account_id: accountId,
    counterparty_id: counterpartyId,
    payment_detail_id: paymentDetailId,
    amount: 250,                    // 2.50 GBP; a float is refused before sending
    currency: "GBP",
    payment_type: "bank-transfer",  // or "momo-transfer", "stablecoin-transfer", "book-transfer"
    narration: `Refund for order ${orderId}`,
    unique_reference: reference,
  });
  console.log(transfer.id, transfer.status); // it may be a transfer that already failed: check status
} catch (e) {
  if (!(e instanceof TransferOutcomeUnknownError)) throw e;
  // Nuvion could not be reached. Try again later with the same reference, never a new one.
}
```

What `send` does:

- **No answer, a timeout, a 429 or a 5xx:** it sends again with the same `unique_reference`, up to 3 times (`{ attempts }` changes that), with backoff. Nuvion refuses a second transfer with a reference it has seen, so a repeat cannot pay twice. In the sandbox, 4 sends of one reference at the same moment made exactly one transfer, every time.
- **A 409 for that reference:** it returns the transfer that already has it, when its account, amount, currency and payment type match. If they do not, the reference was reused for a different payment and it throws `TransferReferenceConflictError`, with the existing transfer on `transfer`.
- **Still no answer after the last try:** it looks the reference up and returns the transfer if Nuvion has it. Otherwise it throws `TransferOutcomeUnknownError`.
- **Any other error,** such as insufficient funds, is thrown as Nuvion sent it.

`transfers.create` is still there and sends exactly one request, with none of the above.

### Collecting money

```ts
const session = await nuvion.fundingSessions.create({
  account_id: accountId,
  amount: 2500,                       // 25.00 GBP
  currency: "GBP",
  country_code: "GB",
  funding_type: "open-banking",
  redirect_url: "https://shop.example/return",
  unique_reference: `order-${orderId}`,
  narration: `Order ${orderId}`,
});
console.log(session.checkout_url);    // send the customer here

// Later, read it back rather than trusting the redirect.
const { status } = await nuvion.fundingSessions.get(session.id); // awaiting_user, processing, pending_settlement, settled, failed, expired, cancelled
console.log(status);
```

The customer comes back to `redirect_url` after paying, and also after pressing Cancel or a failed attempt, so the return page cannot assume the payment went through. Read the session with `fundingSessions.get` and act on its `status`: `settled` is paid, `processing` and `pending_settlement` are still on their way, and `awaiting_user`, `failed`, `expired` and `cancelled` are not paid.

### Child entities

Pass `entity_id` to act for a direct child entity. The SDK sends it where Nuvion reads it: in the query for reads, in the body for writes (including a webhook `delete`).

```ts
const page = await nuvion.transfers.list({ entity_id: childEntityId, limit: 10 });
console.log(page.data.length, page.meta.pagination.has_next);
```

### Errors

An API error is a `NuvionApiError` with `status`, Nuvion's `type` (such as `error_transfer_insufficient_funds`), a `message` that names the fields Nuvion objected to, the raw `validations`, and the `requestId` from `x-request-id` to quote to Nuvion support. `isDuplicate` is a 409; `isOutcomeUnknown` is a 408, 429 or 5xx, after which Nuvion may or may not have acted. A request that got no answer at all (a network failure or a timeout) is a `NuvionConnectionError`. All of them extend `NuvionError`.

Reads (GET) are retried twice on a network failure, 408, 429 or 5xx, with backoff and jitter, honouring `Retry-After`. Writes are sent once. Change this with `maxReadRetries`, `retryDelay` (ms) and `timeout` (ms, default 30000). `apiVersion` pins an `X-API-Version`; without it Nuvion uses its latest. `fetch` swaps the HTTP client. `nuvion.request(method, path, { query, body })` reaches an endpoint this release does not wrap, with the same auth, errors and retry rules.

### Webhooks

Verify a delivery over the raw body, exactly as received, with the whole secret including `nv_wsk_`. Never verify parsed and re-encoded JSON: Nuvion signs the bytes it sent.

```ts
import { verifyWebhook, SignatureVerificationError } from "@umohpyro/nuvion";

// A Next.js route handler, or any handler that gives you a Fetch Request.
export async function POST(request: Request) {
  const raw = await request.text(); // the raw body, before any JSON parsing
  let event;
  try {
    event = verifyWebhook(raw, request.headers, process.env.NUVION_WEBHOOK_SECRET!);
  } catch (e) {
    if (e instanceof SignatureVerificationError) return new Response("bad signature", { status: 400 });
    throw e;
  }
  // Deliveries can repeat: skip an x-nuvion-event-id you have already handled.
  // A signature proves who sent the event, not that it is current: act on Nuvion's own record.
  const record = await nuvion.retrieveEventRecord(event);
  console.log(event.event, record);
  return new Response("ok");
}
```

With Express, read the body with `express.raw({ type: "application/json" })` and pass `req.body` (a Buffer) and `req.headers`. Timestamps older or newer than 300 seconds are rejected; change it with `{ tolerance: seconds }`, or `{ tolerance: null }` to skip the check. `verifySignature(rawBody, timestamp, signature, secret)` is the signature check alone, in constant time.

`retrieveEventRecord` fetches the transfer for `inflows.*` and `outflows.*`, the session for `funding_sessions.*`, and the account, account details or entity for theirs.

## What it covers

| Area | Methods |
|---|---|
| Accounts | `create`, `get`, `list`, `all`, `update`, `delete`, `statements` |
| Account details | `create`, `get`, `list` |
| Counterparties | `create`, `get`, `list`, `all`, `update`, `deactivate`, `paymentDetails`, `allPaymentDetails` |
| Payment details | `create`, `get`, `update` |
| FX quotes | `create`, `get` |
| Transfers | `create` (bank, mobile money, stablecoin, book), `get`, `list`, `all` |
| Funding sessions | `create`, `get`, `list`, `all`, `update` (Interac) |
| Entities | `get`, `list`, `all`, `createIndividual`, `updateIndividual`, `createBusiness`, `updateBusiness`, `onboardingProgress`, `submitForReview` |
| Bank codes | `get(country)` |
| Business categories | `list` |
| Cards | `createDisposable`, `createVirtual`, `creationFee`, `list`, `all`, `get`, `transactions`, `allTransactions`, `freeze`, `unfreeze`, `reassign`, `delete` |
| Card funding account (beta, sandbox only) | `create`, `update` |
| Requests for information (`rfis`) | `get` `list` `all` `respond` |
| KYC documents (`documents`) | `upload` |
| Webhooks | `create`, `get`, `list`, `all`, `update`, `delete`, `test`, `logs`, `allLogs`, and `verifyWebhook`, `verifySignature`, `retrieveEventRecord` |

Notes from the sandbox:

- `accounts.get` and `accountDetails.get` wrap the record: `{ account, entity, ... }` and `{ account_detail, entity, account }`. `accounts.create` answers `{ account }` and `accountDetails.create` answers `{ account_details }`.
- `accounts.update` answers with the account as it was before the change; `get` it to read the new values.
- A statement pages under `data.pagination`, not `data.meta.pagination`: pass `pagination.next_cursor` as `cursor` for the next page.
- The account details list sends no `next_cursor`, so it has no `all()`. Ask for up to 100 with `limit`, or filter by `account_id`.
- Creating a counterparty is not deduplicated by Nuvion, so it is sent once, like every write.

**Later:** payment intents and refunds, capital.

Creating a card debits a fee and Nuvion does not deduplicate it, so it is sent once. The card lists answer `{ cards, pagination }` and `{ payments, pagination }`, not the usual `data` and `meta`. In the sandbox, the second page of the card list comes back empty, so `all` asks for 100 cards a page: beyond 100, filter by `account_id`. After a failure, list the account's cards before you try again.

### Not yet tested

- **Interac funding sessions.** `fundingSessions.create` has been run with open banking only, and `fundingSessions.update` has only been shown to reach Nuvion (an open banking session is refused with a 422, as documented). Mobile money and crypto sessions use the same call, as the Better Auth plugin does, but were not run here.
- **Production.** Everything was run against the sandbox. Production uses the same calls on `https://api.nuvion.co`.
- **Bun, Deno and edge runtimes.**

## Develop

```sh
npm install
npm test                                   # builds, then runs the unit tests
NUVION_API_KEY=<sandbox key> npm run smoke  # every call against the sandbox
NUVION_API_KEY=<sandbox key> npm run readme # type checks and runs the examples in this README
```

The smoke script sends small sandbox transfers, creates an account, counterparties and payment details, and registers a webhook that it deletes at the end. `--entities` also creates and updates two child entities. To receive the deliveries, point a public HTTPS URL at port 8787 (for example `cloudflared tunnel --url http://localhost:8787`) and set `SMOKE_WEBHOOK_URL`; with `--write-fixtures` it saves them for the webhook tests. See [CHANGELOG.md](https://github.com/umohpyro/nuvion-node/blob/main/CHANGELOG.md) for changes.

## The rules every Nuvion SDK follows

These come from the [Nuvion docs](https://docs.nuvion.co) and from testing against the sandbox. They keep the SDKs consistent, so what you learn in one carries to the others.

1. **Environment is explicit.** The sandbox host is `https://api.nuvion.dev` and production is `https://api.nuvion.co`. Both use keys that start with `nv_live_`, so the key does not say which one it is for. There is no default environment.
2. **Secret keys only.** Requests send `Authorization: Bearer <secret key>`. A publishable key (`_pk_`) is refused by the API with `401 error_auth_credentials_invalid`, so the SDK rejects it before sending and says why.
3. **Amounts are integers** in the smallest currency unit. `10000` is 100.00 in a two-decimal currency. Never a float.
4. **One response shape.** Responses carry `status`, `message` and `data`. List calls return records under `data.data` and cursors under `data.meta.pagination`, with `limit` from 1 to 100 (default 20).
5. **One error shape.** An API error becomes a typed error holding the HTTP status, `type` (such as `error_transfer_insufficient_funds`), `message`, any `validations`, and the `x-request-id` response header, so a failed call can be traced with Nuvion.
6. **Money never moves twice.** A transfer's `unique_reference` is the only idempotency control: Nuvion makes at most one transfer per reference and answers a repeat with `409 error_duplicate_resource`. `transfers.send` relies on that to send again, with the same reference only, when an answer is lost, and reads the transfer back on a 409. Nothing else that creates money movement is retried, funding sessions included. Reads and rate limit responses may be retried with backoff. Creating counterparties is not deduplicated, so a retry would create a second one.
7. **Child entities.** Pass `entity_id` to act for a direct child: in the query string for reads and in the body for writes.
8. **Versions are optional.** Without an `X-API-Version` header, requests use the latest version (`2026-02-06` today). The SDK lets callers pin one.
9. **Webhooks are verified on the raw body.** Nuvion signs `{timestamp}.{raw body}` with HMAC-SHA256, using the whole secret including its `nv_wsk_` prefix. The digest is lowercase hex in `x-nuvion-event-signature`, with no prefix, and the timestamp is the exact `x-nuvion-event-timestamp` string. Comparison is constant time, and old timestamps are rejected within a tolerance the caller can set. A valid signature proves the sender, not that the event is current, so the SDK also offers a helper to fetch the record before acting.
10. **Nothing secret in logs.** Keys, webhook secrets and card numbers are never logged or put in error messages.
11. **Everything is tested against the sandbox**, and every example in the README is run.

In this SDK, rule 6 is applied to every write: the SDK retries only reads, including reads answered with a rate limit. The key is held in a private field, so it does not show in `console.log`, `util.inspect` or `JSON.stringify`, and a key or API version with spaces or line breaks is refused so neither can add a header. Requests do not follow redirects.

## Other Nuvion SDKs and tools

| SDK | Language | Package |
|---|---|---|
| [`nuvion-php`](https://github.com/umohpyro/nuvion-php) | PHP | [`umohpyro/nuvion`](https://packagist.org/packages/umohpyro/nuvion) on Packagist: `composer require umohpyro/nuvion` |
| [`nuvion-python`](https://github.com/umohpyro/nuvion-python) | Python (sync and async) | [`umohpyro-nuvion`](https://pypi.org/project/umohpyro-nuvion/) on PyPI: `pip install umohpyro-nuvion`, with a [live example](https://nuvion-python.umoh.name.ng) |
| [`nuvion-go`](https://github.com/umohpyro/nuvion-go) | Go | [`nuvion-go`](https://pkg.go.dev/github.com/umohpyro/nuvion-go): `go get github.com/umohpyro/nuvion-go`, with a [live example](https://nuvion-go.umoh.name.ng) |
| [`nuvion-rust`](https://github.com/umohpyro/nuvion-rust) | Rust | [`nuvion-unofficial`](https://crates.io/crates/nuvion-unofficial) on crates.io: `cargo add nuvion-unofficial`, with a [live example](https://nuvion-rust.umoh.name.ng) |

Using Laravel? [`umohpyro/nuvion-laravel`](https://github.com/umohpyro/nuvion-laravel) builds open banking and bank transfer payments with verified webhooks on the PHP SDK: `composer require umohpyro/nuvion-laravel`.

Also: the [corridor tester](https://corridors.umoh.name.ng), which runs each rail in the sandbox and shows every request and response, and the [Nuvion documentation](https://docs.nuvion.co).

The Better Auth plugin ([better-auth-nuvion](https://www.npmjs.com/package/@umohpyro/better-auth-nuvion)) is a separate, higher level package for Better Auth apps. This SDK is the general client; the plugin could build on it later.

## Plan

- [x] Write the typed client core: auth, environments, errors, request IDs, pagination, retries for reads
- [x] First release endpoints, each checked against the sandbox (Interac still to run)
- [x] Webhook verification, with tests built from real signed events
- [x] README examples that run, and a changelog
- [x] Publish version 0.1.0

## Disclaimer

This is an independent project and not an official Nuvion product. Versions before 1.0 may change. Try it in the sandbox before you use it with production money. It is released under the [MIT licence](https://github.com/umohpyro/nuvion-node/blob/main/LICENSE).
