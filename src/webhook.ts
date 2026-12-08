import { createHmac, timingSafeEqual } from "node:crypto";
import { SignatureVerificationError } from "./errors.js";
import type { WebhookEvent } from "./types.js";

export const DEFAULT_TOLERANCE_SECONDS = 300;

/** A Fetch `Headers`, or Node's `req.headers` (any letter case, a value or an array of them). */
export type HeaderSource = { get(name: string): string | null } | Record<string, string | string[] | undefined>;

export interface VerifyOptions {
  /** How old (or how far ahead) the timestamp may be, in seconds. Default 300. `null` skips the check. */
  tolerance?: number | null;
  /** The time to compare with, in milliseconds. Default `Date.now()`. */
  now?: number;
}

/**
 * Checks that a webhook came from Nuvion and returns its body. Nuvion signs `{timestamp}.{raw body}` with HMAC-SHA256,
 * keyed with the whole secret (including `nv_wsk_`), and sends the lowercase hex digest in `x-nuvion-event-signature`.
 *
 * Pass the raw body exactly as received (`await request.text()`, or the Buffer from `express.raw()`), never parsed and
 * re-encoded JSON. A valid signature proves who sent the event, not that it is current: fetch the record before acting.
 *
 * @throws SignatureVerificationError
 */
export function verifyWebhook<D = Record<string, any>>(
  rawBody: string | Uint8Array,
  headers: HeaderSource,
  secret: string,
  options: VerifyOptions = {},
): WebhookEvent<D> {
  if (typeof rawBody !== "string" && !(rawBody instanceof Uint8Array))
    throw new TypeError("Pass the raw request body (a string or Buffer), not parsed JSON: the signature covers the exact bytes.");
  const timestamp = header(headers, "x-nuvion-event-timestamp");
  const signature = header(headers, "x-nuvion-event-signature");
  if (!timestamp || !signature) throw new SignatureVerificationError("The Nuvion signature headers are missing.");
  if (!verifySignature(rawBody, timestamp, signature, secret))
    throw new SignatureVerificationError("The signature does not match: wrong secret, or the body was changed.");

  const tolerance = options.tolerance === undefined ? DEFAULT_TOLERANCE_SECONDS : options.tolerance;
  if (tolerance !== null) {
    const sent = Date.parse(timestamp);
    if (Number.isNaN(sent) || Math.abs((options.now ?? Date.now()) - sent) > tolerance * 1000)
      throw new SignatureVerificationError("The event timestamp is outside the allowed window.");
  }

  let event: unknown;
  try {
    event = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    event = undefined;
  }
  if (!event || typeof event !== "object" || Array.isArray(event))
    throw new SignatureVerificationError("The signed body is not a JSON object.");
  return event as WebhookEvent<D>;
}

/** The signature check alone, in constant time. Use the timestamp header value exactly as received. */
export function verifySignature(rawBody: string | Uint8Array, timestamp: string, signature: string, secret: string): boolean {
  if (!secret || !timestamp || !signature) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest();
  // A signature that is not 64 hex characters cannot match; checking first keeps timingSafeEqual's lengths equal.
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

function header(headers: HeaderSource, name: string): string | undefined {
  let value: unknown;
  if (typeof (headers as { get?: unknown }).get === "function") {
    value = (headers as { get(n: string): string | null }).get(name);
  } else {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
    value = key === undefined ? undefined : (headers as Record<string, unknown>)[key];
  }
  if (Array.isArray(value)) value = value[0];
  return typeof value === "string" && value !== "" ? value : undefined;
}
