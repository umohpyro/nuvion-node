import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SignatureVerificationError, verifySignature, verifyWebhook } from "../dist/esm/index.js";

// Real sandbox deliveries, saved byte for byte by `npm run smoke -- --write-fixtures` to a webhook that was then deleted.
const { secret, deliveries } = JSON.parse(readFileSync(new URL("./fixtures/webhooks.json", import.meta.url), "utf8"));
const at = (d) => Date.parse(d.timestamp);
const headers = (d) => ({ "x-nuvion-event-timestamp": d.timestamp, "x-nuvion-event-signature": d.signature });

test("the fixtures hold real transfer and account events", () => {
  const events = deliveries.map((d) => d.event);
  for (const e of ["outflows.created", "outflows.completed", "inflows.completed", "accounts.created"]) assert.ok(events.includes(e), e);
});

for (const d of deliveries) {
  test(`a real ${d.event} delivery verifies, as a string and as a Buffer`, () => {
    const event = verifyWebhook(d.body, headers(d), secret, { now: at(d) + 5_000 });
    assert.equal(event.event, d.event);
    assert.deepEqual(verifyWebhook(Buffer.from(d.body), headers(d), secret, { now: at(d) }), event);
  });
}

const d = deliveries.find((x) => x.event === "outflows.completed");

test("Fetch Headers and Node's req.headers in any letter case both work", () => {
  const h = new Headers({ "X-Nuvion-Event-Timestamp": d.timestamp, "X-Nuvion-Event-Signature": d.signature });
  assert.equal(verifyWebhook(d.body, h, secret, { now: at(d) }).data.amount, 100);
  const node = { "X-Nuvion-Event-Timestamp": [d.timestamp], "x-nuvion-event-signature": d.signature };
  assert.equal(verifyWebhook(d.body, node, secret, { now: at(d) }).event, "outflows.completed");
});

test("a changed body is rejected", () => {
  const changed = d.body.replace('"amount":100', '"amount":900');
  assert.notEqual(changed, d.body);
  assert.throws(() => verifyWebhook(changed, headers(d), secret, { now: at(d) }), SignatureVerificationError);
});

test("re-encoded JSON is not the raw body", () => {
  const reencoded = JSON.stringify(JSON.parse(d.body), null, 2);
  assert.throws(() => verifyWebhook(reencoded, headers(d), secret, { now: at(d) }), /does not match/);
  assert.throws(() => verifyWebhook(JSON.parse(d.body), headers(d), secret), /raw request body/);
});

test("the whole secret is the key: without nv_wsk_ it fails", () => {
  assert.equal(verifySignature(d.body, d.timestamp, d.signature, secret), true);
  assert.equal(verifySignature(d.body, d.timestamp, d.signature, secret.replace(/^nv_wsk_/, "")), false);
  assert.equal(verifySignature(d.body, d.timestamp, d.signature, ""), false);
});

test("the timestamp is part of what is signed", () => {
  const later = new Date(at(d) + 1000).toISOString();
  assert.equal(verifySignature(d.body, later, d.signature, secret), false);
});

test("a malformed or uppercase signature is false, not an exception", () => {
  for (const s of ["", "abc", d.signature.toUpperCase(), `sha256=${d.signature}`, d.signature + "00"])
    assert.equal(verifySignature(d.body, d.timestamp, s, secret), false, s);
});

test("an old or future event is rejected, unless the check is off", () => {
  assert.throws(() => verifyWebhook(d.body, headers(d), secret, { now: at(d) + 301_000 }), /outside the allowed window/);
  assert.throws(() => verifyWebhook(d.body, headers(d), secret, { now: at(d) - 301_000 }), /outside the allowed window/);
  assert.doesNotThrow(() => verifyWebhook(d.body, headers(d), secret, { now: at(d) + 3_000_000, tolerance: 3600 }));
  assert.equal(verifyWebhook(d.body, headers(d), secret, { tolerance: null }).event, "outflows.completed");
});

test("missing headers are rejected", () => {
  assert.throws(() => verifyWebhook(d.body, {}, secret), /headers are missing/);
  assert.throws(() => verifyWebhook(d.body, { "x-nuvion-event-timestamp": d.timestamp }, secret), /headers are missing/);
});

test("the secret is not in the error", () => {
  try {
    verifyWebhook(d.body, { ...headers(d), "x-nuvion-event-signature": "0".repeat(64) }, secret);
    assert.fail("accepted a wrong signature");
  } catch (e) {
    assert.ok(!e.message.includes(secret) && !String(e.stack).includes(secret));
  }
});
