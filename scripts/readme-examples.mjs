// Type checks and runs every ```ts example in README.md against the Nuvion sandbox, through the built package.
//
//   NUVION_API_KEY=<sandbox secret key> npm run readme
//
// Each example becomes .readme-check/example-N.ts: a few lines that define the ids it names (accountId, orderId, ...)
// with real sandbox values, then the example as written. Node runs the .ts files directly (Node 22.18 or later).
// The transfer example sends 2.50 GBP in the sandbox. The webhook example is called with a real delivery body,
// signed again with a throwaway secret because the original webhook is gone.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Nuvion } from "../dist/esm/index.js";

const apiKey = process.env.NUVION_API_KEY;
if (!apiKey) throw new Error("Set NUVION_API_KEY to a sandbox secret key.");
const root = new URL("../", import.meta.url);
const dir = new URL(".readme-check/", root);
const examples = [...readFileSync(new URL("README.md", root), "utf8").matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);

// Real ids for the names the examples use.
const nuvion = new Nuvion({ apiKey, environment: "sandbox" });
const accounts = [];
for await (const a of nuvion.accounts.all({ limit: 100 })) accounts.push(a);
const gbp = accounts.filter((a) => a.currency === "GBP").sort((a, b) => b.balance.available - a.balance.available)[0];
const rootId = gbp.entity_id;
let child;
for await (const e of nuvion.entities.all({ limit: 100 })) if (e.parent_entity === rootId && e.status === "approved") { child = e; break; }
const counterparty = await nuvion.counterparties.create({
  type: "individual", nickname: "Jane Smith (nuvion-node readme)",
  profile: { first_name: "Jane", last_name: "Smith", relationship: "customer", email: "jane@example.com", address: { line1: "1 Canada Square", city: "London", state_or_province: "London", postal_code: "E14 5AB", country: "GB" } },
});
const detail = await nuvion.paymentDetails.create({
  payment_method: "bank-transfer", currency: "GBP", account_holder_name: "Jane Smith", counterparty_id: counterparty.id,
  country: "GB", sort_code: "200000", account_number: "55779911", bank_name: "Barclays",
});
const fixtures = JSON.parse(readFileSync(new URL("test/fixtures/webhooks.json", root), "utf8"));
const delivery = fixtures.deliveries.find((d) => d.event === "outflows.completed");

const preamble = (code) =>
  [
    `import * as __sdk from "@umohpyro/nuvion";`,
    `const accountId = ${JSON.stringify(gbp.id)};`,
    `const counterpartyId = ${JSON.stringify(counterparty.id)};`,
    `const paymentDetailId = ${JSON.stringify(detail.id)};`,
    `const childEntityId = ${JSON.stringify(child?.id ?? rootId)};`,
    `const orderId = ${JSON.stringify(randomUUID().slice(0, 8))};`,
    code.includes("new Nuvion(") ? "" : `const nuvion = new __sdk.Nuvion({ apiKey: process.env.NUVION_API_KEY!, environment: "sandbox" });`,
    "",
  ].join("\n");

// Calls the handler the way a server would, with a body Nuvion really sent.
const harness = `
{
  const secret = ${JSON.stringify("nv_wsk_" + randomBytes(32).toString("hex"))};
  process.env.NUVION_WEBHOOK_SECRET = secret;
  const body = ${JSON.stringify(delivery.body)};
  const ts = new Date().toISOString();
  const { createHmac } = await import("node:crypto");
  const sig = createHmac("sha256", secret).update(ts + "." + body).digest("hex");
  const headers = { "content-type": "application/json", "x-nuvion-event-timestamp": ts, "x-nuvion-event-signature": sig };
  const good = await POST(new Request("https://shop.example/hook", { method: "POST", body, headers }));
  if (good.status !== 200) throw new Error("a genuine delivery was refused: " + good.status);
  const bad = await POST(new Request("https://shop.example/hook", { method: "POST", body: body.replace("100", "900"), headers }));
  if (bad.status !== 400) throw new Error("a changed delivery was accepted: " + bad.status);
  console.log("handler: genuine 200, changed 400");
}
`;

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir);
writeFileSync(
  new URL("tsconfig.json", dir),
  JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, types: ["node"], lib: ["ES2022", "DOM"], skipLibCheck: true }, include: ["*.ts"] }),
);
const files = examples.map((code, i) => {
  const name = `example-${i + 1}.ts`;
  writeFileSync(new URL(name, dir), preamble(code) + code + (code.includes("export async function POST") ? harness : ""));
  return name;
});

console.log(`type checking ${files.length} examples`);
execFileSync(process.execPath, [new URL("node_modules/typescript/bin/tsc", root).pathname.replace(/^\/(\w:)/, "$1"), "-p", new URL("tsconfig.json", dir).pathname.replace(/^\/(\w:)/, "$1")], { stdio: "inherit" });

let failed = 0;
for (const name of files) {
  console.log(`\n--- ${name}`);
  try {
    execFileSync(process.execPath, [name], { cwd: dir, stdio: "inherit", env: process.env });
  } catch {
    failed++;
    console.log(`FAIL ${name}`);
  }
}
console.log(`\n${files.length - failed} of ${files.length} examples ran`);
process.exit(failed ? 1 : 0);
