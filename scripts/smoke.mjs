// Runs every first-release call against the Nuvion sandbox through the built package (npm run build first).
//
//   NUVION_API_KEY=<sandbox secret key> npm run smoke
//   npm run smoke -- --entities          also creates and updates two child entities (they stay in the sandbox)
//
// To receive the webhook deliveries themselves, byte for byte, point a public HTTPS URL at a local port and pass it:
//
//   cloudflared tunnel --url http://localhost:8787        (prints https://<name>.trycloudflare.com)
//   SMOKE_WEBHOOK_URL=https://<name>.trycloudflare.com npm run smoke -- --write-fixtures
//
// --write-fixtures saves one delivery of each event to test/fixtures/webhooks.json, for the unit tests.
//
// It sends small sandbox transfers (1.00 GBP by bank and book, 100.00 KES by mobile money, 2.00 USDC), opens a funding
// session, creates one account, counterparties and payment details, and registers a webhook that it deletes at the end.
// The key is read from the environment and never printed.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { Nuvion, NuvionApiError, verifyWebhook } from "../dist/esm/index.js";

const args = new Set(process.argv.slice(2));
const receiverUrl = process.env.SMOKE_WEBHOOK_URL;
const received = [];
let receiver;
if (receiverUrl) {
  receiver = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push({ headers: req.headers, raw: Buffer.concat(chunks), at: Date.now() });
      res.end("ok");
    });
  }).listen(Number(process.env.SMOKE_WEBHOOK_PORT ?? 8787));
}
const apiKey = process.env.NUVION_API_KEY;
if (!apiKey) throw new Error("Set NUVION_API_KEY to a sandbox secret key.");
const nuvion = new Nuvion({ apiKey, environment: "sandbox" });

const results = [];
async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`ok    ${name}${detail ? `  (${detail})` : ""}`);
    return detail;
  } catch (e) {
    results.push({ name, ok: false });
    const extra = e instanceof NuvionApiError ? ` [${e.status} ${e.type ?? ""} request ${e.requestId ?? "-"}]` : "";
    console.log(`FAIL  ${name}: ${e.message}${extra}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(`expected ${what}`);
};
async function rejects(fn, status, type) {
  try {
    await fn();
  } catch (e) {
    expect(e instanceof NuvionApiError, `a NuvionApiError, got ${e?.name}: ${e?.message}`);
    expect(e.status === status, `HTTP ${status}, got ${e.status} ${e.type}`);
    if (type) expect(e.type === type, `${type}, got ${e.type}`);
    expect(typeof e.requestId === "string" && e.requestId.length > 0, "an x-request-id");
    return `${e.status} ${e.type}, request id kept`;
  }
  throw new Error(`expected HTTP ${status}, but the call succeeded`);
}
const ref = (what) => `nuvion-node-smoke-${what}-${randomUUID().slice(0, 8)}`;
const richest = (accounts, currency) =>
  accounts.filter((a) => a.currency === currency && a.status === "active").sort((a, b) => b.balance.available - a.balance.available)[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GB = { line1: "1 Canada Square", city: "London", state_or_province: "London", postal_code: "E14 5AB", country: "GB" };
const KE = { line1: "Kenyatta Avenue", city: "Nairobi", state_or_province: "Nairobi", postal_code: "00100", country: "KE" };
const US = { line1: "1 Main Street", city: "New York", state_or_province: "NY", postal_code: "10001", country: "US" };
const person = (first, last, address) => ({
  type: "individual",
  nickname: `${first} ${last} (nuvion-node smoke)`,
  profile: { first_name: first, last_name: last, relationship: "vendor", email: `${first.toLowerCase()}@example.com`, address },
});

// --- Webhook first, so the deliveries of everything below are logged against it.
let webhook;
await step("webhooks.create", async () => {
  webhook = await nuvion.webhooks.create({
    url: receiverUrl ?? "https://nuvion-node-smoke.invalid/hook",
    description: "nuvion-node smoke (deleted at the end)",
    expires_in: 2_592_000,
    enabled_events: { all: true },
  });
  expect(webhook.id && webhook.secret?.startsWith("nv_wsk_"), "an id and an nv_wsk_ secret");
  return webhook.id;
});

// --- Entities
let rootEntityId;
await step("entities.list", async () => {
  const page = await nuvion.entities.list({ limit: 5 });
  expect(Array.isArray(page.data) && page.meta.pagination, "a page");
  return `${page.data.length} on the first page`;
});
let accounts = [];
await step("accounts.all (every page)", async () => {
  for await (const a of nuvion.accounts.all({ limit: 50 })) accounts.push(a);
  expect(accounts.length > 0, "accounts");
  rootEntityId = accounts[0].entity_id;
  return `${accounts.length} accounts`;
});
await step("entities.get", async () => {
  const e = await nuvion.entities.get(rootEntityId);
  expect(e.entity.id === rootEntityId, "the entity");
  return e.entity.status;
});
await step("entities.all (two pages of 1)", async () => {
  let n = 0;
  for await (const _ of nuvion.entities.all({ limit: 1 })) if (++n === 2) break;
  expect(n === 2, "two entities across two pages");
});
if (args.has("--entities")) {
  const tag = Date.now().toString(36);
  let individualId, businessId;
  await step("entities.createIndividual", async () => {
    const r = await nuvion.entities.createIndividual({
      name: `Smoke Person ${tag}`,
      person: { first_name: "Smoke", last_name: `Person ${tag}`, date_of_birth: "1990-01-15", email: `smoke.${tag}@example.com`, nationality: "GB", gender: "f", phonenumber: "+447700900123" },
    });
    individualId = r.entity?.id ?? r.id;
    expect(typeof individualId === "string", "an entity id");
    return individualId;
  });
  await step("entities.updateIndividual", async () => {
    await nuvion.entities.updateIndividual(individualId, { person: { middle_name: "Updated" } });
    const e = await nuvion.entities.get(individualId);
    expect(e.person?.middle_name === "Updated", "the new middle name");
  });
  await step("entities.createBusiness", async () => {
    const r = await nuvion.entities.createBusiness({
      name: `Smoke Business ${tag}`,
      business: {
        legal_name: `Smoke Business ${tag} Limited`, industry: "Technology", email: `biz.${tag}@example.com`, type: "llc",
        description: "A test business made by the nuvion-node smoke script.", registration_number: `SMOKE-${tag}`,
        incorporation_meta: { year: 2020, month: 1, country: "GB", state: "London" },
      },
    });
    businessId = r.entity?.id ?? r.id;
    expect(typeof businessId === "string", "an entity id");
    return businessId;
  });
  await step("entities.updateBusiness", async () => {
    await nuvion.entities.updateBusiness(businessId, { business: { trade_name: `Smoke ${tag}` } });
    const e = await nuvion.entities.get(businessId);
    expect(e.business?.trade_name === `Smoke ${tag}`, "the new trade name");
  });
}

// --- Accounts
const gbp = richest(accounts, "GBP");
let created;
await step("accounts.list", async () => {
  const page = await nuvion.accounts.list({ limit: 2 });
  expect(page.data.length === 2 && page.meta.pagination.has_next !== undefined, "a page of two");
});
await step("accounts.create", async () => {
  created = (await nuvion.accounts.create({ type: "checking", currency: "GBP", display_name: `nuvion-node smoke ${Date.now()}` })).account;
  expect(created.id && created.nuvion_ban, "an account with a nuvion_ban");
  return created.id;
});
await step("accounts.get", async () => {
  const a = await nuvion.accounts.get(gbp.id);
  expect(a.account.id === gbp.id && Number.isInteger(a.account.balance.available), "the account and an integer balance");
  return `balance ${a.account.balance.available}`;
});
await step("accounts.update", async () => {
  const name = `${created.display_name} renamed`;
  await nuvion.accounts.update(created.id, { display_name: name });
  expect((await nuvion.accounts.get(created.id)).account.display_name === name, "the new name");
});
await step("accounts.statements", async () => {
  const now = new Date();
  const s = await nuvion.accounts.statements(gbp.id, { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, limit: 5, include_pending: true });
  expect(s.account_id === gbp.id && Array.isArray(s.transactions) && s.pagination, "a statement");
  return `${s.transactions.length} transactions, has_next ${s.pagination.has_next}`;
});

// --- Account details
await step("accountDetails.list", async () => {
  const page = await nuvion.accountDetails.list({ limit: 5 });
  expect(page.data.length > 0, "account details");
  const d = await nuvion.accountDetails.get(page.data[0].id);
  expect(d.account_detail.id === page.data[0].id, "the same record from get");
  return "and get";
});
await step("accountDetails.create", async () => {
  const d = await nuvion.accountDetails.create({ account_id: created.id });
  const rec = d.account_details ?? d;
  expect(rec.id && rec.account_id === created.id, "details for the new account");
  return rec.status;
});

// --- Bank codes, FX
await step("bankCodes.get", async () => {
  const banks = await nuvion.bankCodes.get("NG");
  expect(Array.isArray(banks) && banks[0]?.bank_name, "a list of banks");
  return `${banks.length} banks in NG`;
});
let quote;
await step("fxQuotes.create", async () => {
  quote = await nuvion.fxQuotes.create({ from_currency: "GBP", to_currency: "EUR", amount_from: 1000, account_id: gbp.id });
  expect(quote.id && Number.isInteger(quote.amount_to), "a quote");
  return `rate ${quote.rate}`;
});
await step("fxQuotes.get", async () => {
  expect((await nuvion.fxQuotes.get(quote.id)).id === quote.id, "the quote");
});

// --- Counterparties and payment details
let jane, janeBank;
await step("counterparties.create", async () => {
  jane = await nuvion.counterparties.create(person("Jane", "Smith", GB));
  expect(jane.id, "a counterparty");
  return jane.id;
});
await step("counterparties.get", async () => {
  expect((await nuvion.counterparties.get(jane.id)).id === jane.id, "the counterparty");
});
await step("counterparties.update", async () => {
  await nuvion.counterparties.update(jane.id, { nickname: "Jane Smith (renamed by smoke)" });
  expect((await nuvion.counterparties.get(jane.id)).nickname === "Jane Smith (renamed by smoke)", "the new nickname");
});
await step("counterparties.list and all", async () => {
  const page = await nuvion.counterparties.list({ limit: 1 });
  let n = 0;
  for await (const _ of nuvion.counterparties.all({ limit: 1 })) if (++n === 2) break;
  expect(page.data.length === 1 && n === 2, "one page, then two records across pages");
});
await step("paymentDetails.create", async () => {
  janeBank = await nuvion.paymentDetails.create({
    payment_method: "bank-transfer", currency: "GBP", account_holder_name: "Jane Smith", counterparty_id: jane.id,
    country: "GB", sort_code: "200000", account_number: "55779911", bank_name: "Barclays",
  });
  expect(janeBank.id, "a payment detail");
  return janeBank.id;
});
await step("paymentDetails.get", async () => {
  expect((await nuvion.paymentDetails.get(janeBank.id)).id === janeBank.id, "the payment detail");
});
await step("paymentDetails.update", async () => {
  await nuvion.paymentDetails.update(janeBank.id, { account_holder_name: "Jane A Smith" });
  expect((await nuvion.paymentDetails.get(janeBank.id)).account_holder_name === "Jane A Smith", "the new holder name");
});

// --- Transfers, one per rail
const sent = [];
async function send(label, source, currency, counterparty, detail, payment_type, amount) {
  return step(`transfers.create (${label})`, async () => {
    expect(source && source.balance.available >= amount * 2, `a ${currency} account with enough balance`);
    const t = await nuvion.transfers.create({
      account_id: source.id, counterparty_id: counterparty, payment_detail_id: detail, amount, currency,
      payment_type, narration: `nuvion-node smoke ${label}`, unique_reference: ref(label),
    });
    expect(t.id && t.unique_reference, "a transfer");
    sent.push(t);
    return `${t.id} ${t.status}`;
  });
}
await send("bank", gbp, "GBP", jane?.id, janeBank?.id, "bank-transfer", 100);

const kes = richest(accounts, "KES");
let amani, amaniMomo;
await step("counterparty and momo payment detail", async () => {
  amani = await nuvion.counterparties.create(person("Amani", "Joseph", KE));
  amaniMomo = await nuvion.paymentDetails.create({
    payment_method: "momo-transfer", currency: "KES", account_holder_name: "Amani Joseph", counterparty_id: amani.id,
    country: "KE", scheme: "mpesa", phone_number: "+254712345678",
  });
});
await send("mobile money", kes, "KES", amani?.id, amaniMomo?.id, "momo-transfer", 10000);

const usc = richest(accounts, "USC");
let alex, alexWallet;
await step("counterparty and wallet payment detail", async () => {
  alex = await nuvion.counterparties.create(person("Alex", "Johnson", US));
  alexWallet = await nuvion.paymentDetails.create({
    payment_method: "stablecoin-transfer", currency: "USC", account_holder_name: "Alex Johnson", counterparty_id: alex.id,
    blockchain_network: "ETH_MAINNET", wallet_address: "0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
  });
});
await send("stablecoin", usc, "USC", alex?.id, alexWallet?.id, "stablecoin-transfer", 200);

let self, selfBook;
// Into another GBP account of the same entity, so the account made above stays empty and can be deleted.
const bookTarget = accounts.filter((a) => a.currency === "GBP" && a.id !== gbp.id && a.nuvion_ban).sort((a, b) => b.balance.available - a.balance.available)[0];
await step("counterparty and book payment detail", async () => {
  self = await nuvion.counterparties.create({
    type: "business", nickname: "nuvion-node smoke account",
    profile: { legal_name: "nuvion-node smoke", relationship: "supplier", email: "smoke@example.com", registered_address: GB },
  });
  selfBook = await nuvion.paymentDetails.create({
    payment_method: "book-transfer", currency: "GBP", account_holder_name: "nuvion-node smoke", counterparty_id: self.id,
    account_number: bookTarget.nuvion_ban,
  });
});
await send("book", gbp, "GBP", self?.id, selfBook?.id, "book-transfer", 100);

await step("transfers.create twice with one unique_reference", async () => {
  const first = sent[0];
  expect(first, "a transfer to repeat");
  return rejects(
    () => nuvion.transfers.create({
      account_id: gbp.id, counterparty_id: jane.id, payment_detail_id: janeBank.id, amount: 100, currency: "GBP",
      payment_type: "bank-transfer", narration: "nuvion-node smoke duplicate", unique_reference: first.unique_reference,
    }),
    409,
    "error_duplicate_resource",
  );
});
await step("transfers.create refused with validations", async () => {
  try {
    await nuvion.transfers.create({ account_id: gbp.id, amount: 100, currency: "GBP", payment_type: "bank-transfer", narration: "x", unique_reference: ref("invalid") });
  } catch (e) {
    expect(e instanceof NuvionApiError && e.status >= 400 && e.status < 500, "a 4xx NuvionApiError");
    expect(e.validations.length > 0 && e.message.includes("("), "validations named in the message");
    return `${e.status} ${e.type}: ${e.message}`;
  }
  throw new Error("the incomplete transfer was accepted");
});
await step("transfers.get", async () => {
  for (const t of sent) expect((await nuvion.transfers.get(t.id)).id === t.id, `transfer ${t.id}`);
  return `${sent.length} read back`;
});
await step("transfers.list by unique_reference", async () => {
  const page = await nuvion.transfers.list({ unique_reference: sent[0].unique_reference, limit: 1 });
  expect(page.data[0]?.id === sent[0].id, "the transfer");
});
await step("transfers.all (two pages of 1)", async () => {
  let n = 0;
  for await (const _ of nuvion.transfers.all({ limit: 1, type: "outflow" })) if (++n === 2) break;
  expect(n === 2, "two transfers");
});

// --- Funding sessions
let session;
await step("fundingSessions.create (open banking)", async () => {
  session = await nuvion.fundingSessions.create({
    account_id: gbp.id, amount: 10000, currency: "GBP", country_code: "GB", funding_type: "open-banking",
    redirect_url: "https://example.com/paid", unique_reference: ref("session"), narration: "nuvion-node smoke",
  });
  expect(session.id && session.checkout_url, "a session with a checkout_url");
  return session.status;
});
await step("fundingSessions.get", async () => {
  expect((await nuvion.fundingSessions.get(session.id)).id === session.id, "the session");
});
await step("fundingSessions.list and all", async () => {
  const page = await nuvion.fundingSessions.list({ limit: 1 });
  let n = 0;
  for await (const _ of nuvion.fundingSessions.all({ limit: 1 })) if (++n === 2) break;
  expect(page.data.length === 1 && n === 2, "a page and two sessions");
});
await step("fundingSessions.update reaches Nuvion (an open-banking session is refused)", async () => {
  try {
    await nuvion.fundingSessions.update(session.id);
  } catch (e) {
    expect(e instanceof NuvionApiError && e.status >= 400 && e.status < 500, "a 4xx NuvionApiError");
    return `${e.status} ${e.type}`;
  }
  return "accepted";
});

// --- Errors before and at the API
await step("a publishable key is refused before sending", async () => {
  try {
    new Nuvion({ apiKey: "nv_live_pk_abc", environment: "sandbox" });
  } catch (e) {
    return e.message;
  }
  throw new Error("accepted a publishable key");
});
await step("a wrong key is a 401 with a request id", () =>
  rejects(() => new Nuvion({ apiKey: "nv_live_not_a_real_key", environment: "sandbox" }).accounts.list(), 401, "error_auth_credentials_invalid"),
);
await step("an unknown transfer is a 404", () => rejects(() => nuvion.transfers.get("01HXYZ0000ABCDEFGHJKMNPQRS"), 404));

// --- Webhook management, a test delivery, and the signed deliveries
await step("webhooks.get, list, all, update", async () => {
  expect((await nuvion.webhooks.get(webhook.id)).id === webhook.id, "the webhook");
  expect((await nuvion.webhooks.list({ limit: 1 })).data.length === 1, "a page");
  let found = false;
  for await (const w of nuvion.webhooks.all({ limit: 50 })) if (w.id === webhook.id) { found = true; break; }
  expect(found, "the webhook in all()");
  await nuvion.webhooks.update(webhook.id, { description: "nuvion-node smoke (updated)" });
  expect((await nuvion.webhooks.get(webhook.id)).description === "nuvion-node smoke (updated)", "the new description");
});
await step("a test delivery", async () => {
  // Not part of the SDK's surface: request() reaches any endpoint.
  const log = await nuvion.request("POST", "/webhook-tests", {
    body: { entity_webhook_id: webhook.id, event_group: "inflows", event_name: "completed" },
  });
  expect(log.request?.headers, "a delivery log");
});

await step("webhooks.logs and allLogs", async () => {
  const logs = [];
  for await (const l of nuvion.webhooks.allLogs({ entity_webhook_id: webhook.id, limit: 100 })) logs.push(l);
  expect((await nuvion.webhooks.logs({ entity_webhook_id: webhook.id, limit: 1 })).data.length === 1, "a page of logs");
  // The log holds the body as parsed JSON. For the test delivery, serialising it again gives the signed string;
  // for other events it may not, which is why a receiver must verify the raw body.
  const test = logs.find((l) => l.request.body?.data?.webhook_id === webhook.id);
  expect(test, "the test delivery in the log");
  verifyWebhook(JSON.stringify(test.request.body), test.request.headers, webhook.secret, { tolerance: null });
  return `${logs.length} deliveries logged, the test delivery verifies`;
});

if (receiverUrl) {
  await step("raw deliveries verified as received", async () => {
    // Transfer events follow within a minute or two; wait for them.
    const has = (e) => received.some((r) => r.headers["x-nuvion-event-signature"] && r.raw.toString().includes(`"${e}"`));
    for (let i = 0; i < 36 && !(has("outflows.completed") && has("inflows.completed")); i++) await sleep(5000);
    const signed = received.filter((r) => r.headers["x-nuvion-event-signature"]);
    expect(signed.length > 0, "deliveries at the receiver");
    for (const r of signed) verifyWebhook(r.raw, r.headers, webhook.secret, { tolerance: 600 });
    return [...new Set(signed.map((r) => JSON.parse(r.raw).event))].join(", ");
  });
  await step("retrieveEventRecord on a real event", async () => {
    const events = received.map((r) => JSON.parse(r.raw)).filter((b) => !b.data?.webhook_id);
    const real = events.find((b) => b.event.startsWith("outflows.")) ?? events.find((b) => b.event.startsWith("accounts."));
    expect(real, "a real event among the deliveries");
    const record = await nuvion.retrieveEventRecord(real);
    const want = real.event.startsWith("accounts.") ? real.data.account.id : real.data.id;
    expect((record.account?.id ?? record.id) === want, "the same record");
    return real.event;
  });
  if (args.has("--write-fixtures")) {
    // One of each event, exactly as received. The webhook is deleted below, so its secret signs nothing any more.
    const seen = new Set();
    const deliveries = received
      .filter((r) => r.headers["x-nuvion-event-signature"])
      .map((r) => ({
        event: JSON.parse(r.raw).event,
        timestamp: r.headers["x-nuvion-event-timestamp"],
        signature: r.headers["x-nuvion-event-signature"],
        body: r.raw.toString("utf8"),
      }))
      // account_details.updated carries the issuing bank's own account details, which stay out of the repository.
      .filter((d) => d.event !== "account_details.updated" && !seen.has(d.event) && seen.add(d.event));
    writeFileSync(
      new URL("../test/fixtures/webhooks.json", import.meta.url),
      JSON.stringify({ note: "Real sandbox deliveries, as received, to a webhook that was then deleted.", secret: webhook.secret, deliveries }, null, 2) + "\n",
    );
    console.log(`wrote ${deliveries.length} deliveries to test/fixtures/webhooks.json`);
  }
}

// --- Clean up
await step("webhooks.delete", async () => {
  await nuvion.webhooks.delete(webhook.id);
  await rejects(() => nuvion.webhooks.get(webhook.id), 404);
});
if (created) {
  // Not in this release's surface; the smoke account would otherwise pile up.
  await nuvion.request("DELETE", `/accounts/${created.id}`).catch((e) => console.log(`note: the smoke account was not deleted (${e.message})`));
}

receiver?.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
