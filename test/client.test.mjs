import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  Nuvion,
  NuvionApiError,
  NuvionConnectionError,
  TransferOutcomeUnknownError,
  TransferReferenceConflictError,
} from "../dist/esm/index.js";

const KEY = "nv_live_sk_TESTKEY123";

/** A fetch that answers from a list, and records what it was sent. */
function fake(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: new URL(url), method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    const { status = 200, body = { status: "success", message: "ok", data: {} }, headers = {} } = a ?? {};
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "x-request-id": "req_1", ...headers } });
  };
  return { fetch, calls };
}
const client = (f, more = {}) => new Nuvion({ apiKey: KEY, environment: "sandbox", fetch: f.fetch, retryDelay: 0, ...more });
const ok = (data) => ({ body: { status: "success", message: "ok", data } });

test("the key and the environment are required, with no default", () => {
  assert.throws(() => new Nuvion({ environment: "sandbox" }), /apiKey is required/);
  assert.throws(() => new Nuvion({ apiKey: KEY }), /environment is required/);
  assert.throws(() => new Nuvion({ apiKey: KEY, environment: "staging" }), /environment is required/);
  assert.throws(() => new Nuvion({ apiKey: KEY, environment: "toString" }), /environment is required/);
});

test("a publishable key is refused before anything is sent, and the message holds no key", () => {
  const f = fake();
  assert.throws(() => new Nuvion({ apiKey: "nv_live_pk_SECRETPART", environment: "sandbox", fetch: f.fetch }), (e) => {
    assert.match(e.message, /publishable key/);
    assert.ok(!e.message.includes("SECRETPART"));
    return true;
  });
  assert.equal(f.calls.length, 0);
});

test("a key with spaces or line breaks is refused", () => {
  assert.throws(() => new Nuvion({ apiKey: "nv_live_abc\r\nX-Evil: 1", environment: "sandbox" }), /spaces or line breaks/);
  assert.throws(() => new Nuvion({ apiKey: KEY, environment: "sandbox", apiVersion: "2026 02" }), /apiVersion/);
});

test("the key never shows in inspect, console.log or JSON", () => {
  const n = client(fake());
  assert.ok(!inspect(n, { depth: 5 }).includes("TESTKEY"));
  assert.equal(JSON.stringify(n), '{"environment":"sandbox"}');
});

test("each environment has its own host", async () => {
  const f = fake(ok({ data: [], meta: { pagination: { has_next: false } } }));
  await client(f).accounts.list();
  await client(f, { environment: "production" }).accounts.list();
  assert.equal(f.calls[0].url.origin, "https://api.nuvion.dev");
  assert.equal(f.calls[1].url.origin, "https://api.nuvion.co");
});

test("a read sends the key, the version and entity_id in the query, and returns data", async () => {
  const f = fake(ok({ id: "tr_1", amount: 100 }));
  const t = await client(f, { apiVersion: "2026-02-06" }).transfers.get("tr/1?x", { entity_id: "ent_child" });
  assert.deepEqual(t, { id: "tr_1", amount: 100 });
  const c = f.calls[0];
  assert.equal(c.method, "GET");
  assert.equal(c.url.pathname, "/transfers/tr%2F1%3Fx");
  assert.equal(c.url.searchParams.get("entity_id"), "ent_child");
  assert.equal(c.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(c.headers["X-API-Version"], "2026-02-06");
  assert.equal(c.headers["User-Agent"], `nuvion-node/${JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version}`);
  assert.equal(c.body, undefined);
});

test("a write sends entity_id in the JSON body, and drops undefined query values", async () => {
  const f = fake(ok({ id: "pd_1" }));
  await client(f).paymentDetails.create({ payment_method: "bank-transfer", currency: "GBP", account_holder_name: "J", counterparty_id: "cp", entity_id: "ent_child" });
  assert.equal(f.calls[0].body.entity_id, "ent_child");
  assert.equal(f.calls[0].headers["Content-Type"], "application/json");
  await client(f).transfers.list({ type: "inflow", cursor: undefined, limit: null });
  assert.equal(f.calls[1].url.search, "?type=inflow");
});

test("a webhook delete puts entity_id in the body", async () => {
  const f = fake(ok({}));
  await client(f).webhooks.delete("wh_1", { entity_id: "ent_child" });
  await client(f).webhooks.delete("wh_2");
  assert.deepEqual(f.calls[0].body, { entity_id: "ent_child" });
  assert.equal(f.calls[0].url.search, "");
  assert.equal(f.calls[1].body, undefined);
});

test("an empty id is refused", () => {
  assert.throws(() => client(fake()).transfers.get(""), /id is required/);
});

test("an amount that is not an integer is refused before sending", async () => {
  const f = fake();
  for (const amount of [10.5, "1000", Number.NaN, 2 ** 60])
    await assert.rejects(client(f).transfers.create({ amount, account_id: "a" }), /integer in the smallest currency unit/);
  await assert.rejects(client(f).fxQuotes.create({ from_currency: "GBP", to_currency: "EUR", amount_from: 12.34 }), /amount_from/);
  await assert.rejects(client(f).transfers.create({ amount: 100, meta: { fee: { amount: 1.5 } } }), /meta\.fee\.amount must be an integer/);
  await assert.rejects(client(f).transfers.create({ amount: 100, splits: [{ amount: 1 }, { amount: "2" }] }), /splits\[1\]\.amount/);
  assert.equal(f.calls.length, 0);
});

test("an API error keeps status, type, message, validations and the request id", async () => {
  const body = {
    status: "error",
    message: "Validation failed for one or more fields",
    type: "error_validation_error",
    validations: [{ to_currency: { type: "error_validation_required_field_missing", message: "The 'to_currency' field is required." } }],
  };
  const f = fake({ status: 422, body, headers: { "x-request-id": "req_422" } });
  const e = await client(f).fxQuotes.create({ from_currency: "GBP" }).catch((x) => x);
  assert.ok(e instanceof NuvionApiError);
  assert.equal(e.status, 422);
  assert.equal(e.type, "error_validation_error");
  assert.equal(e.requestId, "req_422");
  assert.deepEqual(e.validations, body.validations);
  assert.equal(e.message, "Validation failed for one or more fields (to_currency: The 'to_currency' field is required.)");
  assert.equal(e.isDuplicate, false);
  assert.equal(e.isOutcomeUnknown, false);
});

test("a 409 is a duplicate; a body that is not JSON still gives an error", async () => {
  const dup = await client(fake({ status: 409, body: { type: "error_duplicate_resource", message: "dup" } })).transfers.create({}).catch((x) => x);
  assert.equal(dup.isDuplicate, true);
  const html = await client(fake({ status: 502, body: "<html>bad gateway</html>" }), { maxReadRetries: 0 }).accounts.list().catch((x) => x);
  assert.equal(html.status, 502);
  assert.equal(html.message, "Nuvion returned HTTP 502.");
  assert.equal(html.isOutcomeUnknown, true);
  const notJson = await client(fake({ status: 200, body: "OK" })).accounts.list().catch((x) => x);
  assert.match(notJson.message, /not JSON/);
});

test("a read is retried on 5xx, 429 (honouring Retry-After) and network failures", async () => {
  const page = ok({ data: [{ id: "a" }], meta: { pagination: { has_next: false } } });
  const f = fake({ status: 503 }, { status: 429, headers: { "retry-after": "0" } }, new TypeError("fetch failed"), page);
  const r = await client(f, { maxReadRetries: 3 }).accounts.list();
  assert.equal(r.data[0].id, "a");
  assert.equal(f.calls.length, 4);
});

test("a read gives up after maxReadRetries", async () => {
  const f = fake({ status: 500 });
  const e = await client(f, { maxReadRetries: 1 }).transfers.get("t").catch((x) => x);
  assert.equal(e.status, 500);
  assert.equal(f.calls.length, 2);
});

test("money never moves twice: transfer and funding session creates are sent once", async () => {
  for (const send of [(n) => n.transfers.create({ amount: 100 }), (n) => n.fundingSessions.create({ amount: 100 })]) {
    const f5 = fake({ status: 503 });
    assert.equal((await send(client(f5)).catch((x) => x)).status, 503);
    assert.equal(f5.calls.length, 1);

    const f429 = fake({ status: 429, headers: { "retry-after": "0" } });
    assert.equal((await send(client(f429)).catch((x) => x)).isOutcomeUnknown, true);
    assert.equal(f429.calls.length, 1);

    const net = fake(new TypeError("fetch failed"));
    const e = await send(client(net)).catch((x) => x);
    assert.ok(e instanceof NuvionConnectionError);
    assert.match(e.message, /look the record up before sending it again/);
    assert.equal(net.calls.length, 1);
  }
});

test("other writes are sent once too", async () => {
  const f = fake({ status: 500 });
  await client(f).counterparties.create({ type: "business", profile: {} }).catch(() => {});
  await client(f).webhooks.update("w", {}).catch(() => {});
  assert.equal(f.calls.length, 2);
});

test("a timeout is a connection error", async () => {
  // The timer stands in for the open socket of a real fetch, which keeps the process alive while it waits.
  const slow = (url, init) =>
    new Promise((_, reject) => {
      const keepAlive = setTimeout(() => {}, 5000);
      init.signal.addEventListener("abort", () => (clearTimeout(keepAlive), reject(init.signal.reason)));
    });
  const e = await new Nuvion({ apiKey: KEY, environment: "sandbox", fetch: slow, timeout: 20, maxReadRetries: 0 }).accounts.list().catch((x) => x);
  assert.ok(e instanceof NuvionConnectionError);
  assert.match(e.message, /timed out/);
});

test("all() follows next_cursor while has_next is true", async () => {
  const page = (ids, next) => ok({ data: ids.map((id) => ({ id })), meta: { pagination: { has_next: Boolean(next), next_cursor: next ?? null } } });
  const f = fake(page(["a", "b"], "c1"), page(["c"], "c2"), page(["d"]));
  const seen = [];
  for await (const t of client(f).transfers.all({ limit: 2, type: "inflow" })) seen.push(t.id);
  assert.deepEqual(seen, ["a", "b", "c", "d"]);
  assert.deepEqual(f.calls.map((c) => c.url.searchParams.get("cursor")), [null, "c1", "c2"]);
  assert.ok(f.calls.every((c) => c.url.searchParams.get("type") === "inflow"));
});

test("all() stops when has_next is true but no cursor came", async () => {
  const f = fake(ok({ data: [{ id: "a" }], meta: { pagination: { has_next: true } } }));
  const seen = [];
  for await (const t of client(f).accounts.all()) seen.push(t.id);
  assert.deepEqual(seen, ["a"]);
  assert.equal(f.calls.length, 1);
});

test("retrieveEventRecord reads the record the event is about", async () => {
  const { deliveries } = JSON.parse(readFileSync(new URL("./fixtures/webhooks.json", import.meta.url), "utf8"));
  const f = fake(ok({ id: "x" }));
  const n = client(f);
  const outflow = JSON.parse(deliveries.find((d) => d.event === "outflows.completed").body);
  await n.retrieveEventRecord(outflow);
  assert.equal(f.calls[0].url.pathname, `/transfers/${outflow.data.id}`);
  assert.equal(f.calls[0].url.searchParams.get("entity_id"), outflow.data.entity_id);
  const account = JSON.parse(deliveries.find((d) => d.event === "accounts.created").body);
  await n.retrieveEventRecord(account);
  assert.equal(f.calls[1].url.pathname, `/accounts/${account.data.account.id}`);
  await n.retrieveEventRecord({ event: "funding_sessions.updated", data: { id: "fs_1", funding_session_id: "fs_1" } });
  assert.equal(f.calls[2].url.pathname, "/funding-sessions/fs_1");
  assert.throws(() => n.retrieveEventRecord({ event: "inflows.completed", data: { webhook_id: "w" } }), /test event/);
  assert.throws(() => n.retrieveEventRecord({ event: "cards.created", data: { id: "c" } }), /cannot fetch/);
});

test("the CommonJS build loads with require()", () => {
  const cjs = createRequire(import.meta.url)("@umohpyro/nuvion");
  assert.equal(typeof cjs.Nuvion, "function");
  assert.equal(typeof cjs.verifyWebhook, "function");
  assert.throws(() => new cjs.Nuvion({ apiKey: KEY }), /environment is required/);
});

const SEND = {
  account_id: "acc_1", counterparty_id: "cp_1", payment_detail_id: "pd_1", amount: 100, currency: "GBP",
  payment_type: "book-transfer", narration: "rent", unique_reference: "order-42",
};
const SENT = { id: "tr_1", unique_reference: "order-42", account_id: "acc_1", amount: 100, currency: "GBP", payment_type: "book-transfer", type: "outflow", status: "pending" };
const page = (...data) => ok({ data, meta: { pagination: { has_next: false } } });
const err = (status, type = "x") => ({ status, body: { status: "error", type, message: "no" } });
const posts = (f) => f.calls.filter((c) => c.method === "POST");

test("send: a plain success sends once", async () => {
  const f = fake(ok(SENT));
  assert.deepEqual(await client(f).transfers.send(SEND), SENT);
  assert.equal(f.calls.length, 1);
});

test("send: a lost answer is sent again with the same reference, and a 409 returns the transfer it made", async () => {
  const f = fake(new TypeError("socket hang up"), err(409, "error_duplicate_resource"), page(SENT));
  assert.deepEqual(await client(f).transfers.send(SEND), SENT);
  assert.equal(posts(f).length, 2);
  assert.ok(posts(f).every((c) => c.body.unique_reference === "order-42"));
  assert.equal(f.calls[2].url.searchParams.get("unique_reference"), "order-42");
});

test("send: a 5xx then success sends twice and returns the transfer", async () => {
  const f = fake(err(503), ok(SENT));
  assert.deepEqual(await client(f).transfers.send(SEND), SENT);
  assert.equal(posts(f).length, 2);
});

test("send: no answer on every attempt looks the reference up and returns what it finds", async () => {
  const f = fake(err(500), err(502), err(504), page(SENT));
  assert.deepEqual(await client(f).transfers.send(SEND), SENT);
  assert.equal(posts(f).length, 3);
});

test("send: no answer and nothing found is TransferOutcomeUnknownError, never a new reference", async () => {
  const f = fake(err(500), err(500), page());
  await assert.rejects(client(f).transfers.send(SEND, { attempts: 2 }), (e) => {
    assert.ok(e instanceof TransferOutcomeUnknownError);
    assert.equal(e.uniqueReference, "order-42");
    return true;
  });
  assert.equal(posts(f).length, 2);
});

test("send: a failed lookup after no answer is still TransferOutcomeUnknownError", async () => {
  const f = fake(err(500), new TypeError("down"));
  await assert.rejects(client(f, { maxReadRetries: 0 }).transfers.send(SEND, { attempts: 1 }), TransferOutcomeUnknownError);
});

test("send: a reference already used for a different payment is TransferReferenceConflictError", async () => {
  const f = fake(err(409, "error_duplicate_resource"), page({ ...SENT, amount: 5000 }));
  await assert.rejects(client(f).transfers.send(SEND), (e) => {
    assert.ok(e instanceof TransferReferenceConflictError);
    assert.equal(e.transfer.amount, 5000);
    return true;
  });
  assert.equal(posts(f).length, 1);
});

test("send: a refusal is thrown as it came, sent once, with no lookup", async () => {
  const f = fake(err(400, "error_transfer_insufficient_funds"));
  await assert.rejects(client(f).transfers.send(SEND), (e) => e instanceof NuvionApiError && e.type === "error_transfer_insufficient_funds");
  assert.equal(f.calls.length, 1);
});

test("send: a 409 whose transfer cannot be found is thrown as the 409", async () => {
  const f = fake(err(409, "error_duplicate_resource"), page());
  await assert.rejects(client(f).transfers.send(SEND), (e) => e instanceof NuvionApiError && e.isDuplicate);
});

test("send: the lookup ignores an inflow with the same reference and passes entity_id", async () => {
  const f = fake(err(409), page({ ...SENT, type: "inflow" }));
  await assert.rejects(client(f).transfers.send({ ...SEND, entity_id: "ent_9" }), (e) => e instanceof NuvionApiError && e.isDuplicate);
  assert.equal(f.calls[1].url.searchParams.get("entity_id"), "ent_9");
});

test("requests for information and document upload call the right endpoints", async () => {
  const f = fake(ok({}), ok({}), ok({}), ok({ document: { id: "doc_1" } }));
  const n = client(f);
  await n.rfis.list({ status: "open" });
  await n.rfis.get("rfi_1", { entity_id: "ent_1" });
  await n.rfis.respond("rfi_1", { information: "x" });
  const uploaded = await n.documents.upload({ key: "identity", file: "aGk=" });
  assert.equal(uploaded.document.id, "doc_1");
  assert.deepEqual(
    f.calls.map((c) => `${c.method ?? c.init?.method} ${new URL(c.url).pathname}`),
    ["GET /rfis", "GET /rfis/rfi_1", "PATCH /rfis/rfi_1", "POST /documents"],
  );
});

// method, path, query, body: what each call puts on the wire.
const ENDPOINTS = [
  [(n) => n.cards.createDisposable({ account_id: "a1", card_name: "T" }), "POST /disposable-cards", "", { account_id: "a1", card_name: "T" }],
  [(n) => n.cards.createVirtual({ account_id: "a1", card_name: "T" }), "POST /virtual-cards", "", { account_id: "a1", card_name: "T" }],
  [(n) => n.cards.creationFee("a1", { currency: "USD" }), "GET /card-creation-fee/a1", "?currency=USD"],
  [(n) => n.cards.list({ account_id: "a1" }), "GET /cards", "?account_id=a1"],
  [(n) => n.cards.get("c1", { entity_id: "e1" }), "GET /card-details/c1", "?entity_id=e1"],
  [(n) => n.cards.transactions("c1"), "GET /card-transactions/c1", ""],
  [(n) => n.cards.freeze("c1"), "PATCH /card-details/c1/freeze", ""],
  [(n) => n.cards.unfreeze("c1", { entity_id: "e1" }), "PATCH /card-details/c1/unfreeze", "", { entity_id: "e1" }],
  [(n) => n.cards.reassign("c1", { account_id: "a2" }), "PATCH /cards/c1/account", "", { account_id: "a2" }],
  [(n) => n.cards.delete("c1", { entity_id: "e1" }), "DELETE /card-details/c1", "", { entity_id: "e1" }],
  [(n) => n.cardFundingAccount.create({ name: "J", currency: "USD" }), "POST /card-funding-account", "", { name: "J", currency: "USD" }],
  [(n) => n.cardFundingAccount.update("a1", { default_decision: "decline" }), "PATCH /card-funding-account/a1", "", { default_decision: "decline" }],
  [(n) => n.accounts.delete("a1"), "DELETE /accounts/a1", ""],
  [(n) => n.accounts.delete("a1", { entity_id: "e1" }), "DELETE /accounts/a1", "", { entity_id: "e1" }],
  [(n) => n.counterparties.deactivate("p1", { entity_id: "e1" }), "POST /counterparties/p1/deactivate", "", { entity_id: "e1" }],
  [(n) => n.counterparties.paymentDetails("p1", { currency: "GBP" }), "GET /counterparties/p1/payment-details", "?currency=GBP"],
  [(n) => n.entities.onboardingProgress("e1"), "GET /onboarding-progress", "?entity_id=e1"],
  [(n) => n.entities.submitForReview("e1"), "POST /onboarding-submissions", "", { entity_id: "e1" }],
  [(n) => n.businessCategories.list({ search: "farm" }), "GET /business-categories", "?search=farm"],
  [(n) => n.webhooks.test({ entity_webhook_id: "w1", event_group: "inflows", event_name: "completed" }), "POST /webhook-tests", "", { entity_webhook_id: "w1", event_group: "inflows", event_name: "completed" }],
];

test("cards, onboarding and the other endpoints send what Nuvion expects", async () => {
  for (const [call, line, query, body] of ENDPOINTS) {
    const f = fake();
    await call(client(f));
    const [sent] = f.calls;
    assert.equal(`${sent.method} ${sent.url.pathname}`, line);
    assert.equal(sent.url.search, query, line);
    assert.deepEqual(sent.body, body, line);
  }
});

test("a card is never created twice by a retry, and card and entity ids are required", async () => {
  const f = fake({ status: 503, body: {} });
  await assert.rejects(client(f).cards.createVirtual({ account_id: "a1" }));
  assert.equal(f.calls.length, 1);
  assert.throws(() => client(f).cards.freeze(""), /id is required/);
  assert.throws(() => client(f).entities.submitForReview(""), /id is required/);
});

test("card lists name their records `cards` and `payments`, and all() still walks them", async () => {
  for (const [key, all] of [["cards", (n) => n.cards.all()], ["payments", (n) => n.cards.allTransactions("c1")]]) {
    const f = fake(
      ok({ [key]: [{ id: "a" }], pagination: { has_next: true, next_cursor: "n2" } }),
      ok({ [key]: [{ id: "b" }], pagination: { has_next: false, next_cursor: null } }),
    );
    const got = [];
    for await (const r of all(client(f))) got.push(r.id);
    assert.deepEqual(got, ["a", "b"], key);
    assert.equal(f.calls[1].url.searchParams.get("cursor"), "n2");
  }
});

test("cards.all asks for 100 a page, because Nuvion's later card pages come back empty", async () => {
  const f = fake(ok({ cards: [], pagination: { has_next: false } }));
  for await (const _ of client(f).cards.all({ account_id: "a1" }));
  assert.equal(f.calls[0].url.searchParams.get("limit"), "100");
});
