import type { Transfer } from "./types.js";

/** Every error this package throws. */
export class NuvionError extends Error {
  override name = "NuvionError";
}

/** One field Nuvion objected to, as it sent it: `{ to_currency: { type, message } }`. */
export type Validation = Record<string, { type?: string; message?: string }>;

/** Nuvion answered with an error. */
export class NuvionApiError extends NuvionError {
  override name = "NuvionApiError";

  constructor(
    /** The HTTP status. */
    readonly status: number,
    /** Nuvion's error type, such as `error_transfer_insufficient_funds`. */
    readonly type: string | undefined,
    message: string,
    /** The fields Nuvion objected to. */
    readonly validations: Validation[] = [],
    /** The `x-request-id` header, to quote to Nuvion support. */
    readonly requestId: string | undefined = undefined,
  ) {
    super(message);
  }

  /** 409: the reference was already used. For a transfer, look it up by `unique_reference` rather than sending again. */
  get isDuplicate(): boolean {
    return this.status === 409;
  }

  /** 408, 429 or 5xx: Nuvion may or may not have acted. Check before repeating a request that moves money. */
  get isOutcomeUnknown(): boolean {
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

/**
 * No answer came back: a network failure or a timeout. For a write, Nuvion may or may not have acted, so look the
 * record up (a transfer by its `unique_reference`) before sending it again.
 */
export class NuvionConnectionError extends NuvionError {
  override name = "NuvionConnectionError";
}

/** A webhook failed verification: missing headers, a wrong signature, or a timestamp outside the window. */
export class SignatureVerificationError extends NuvionError {
  override name = "SignatureVerificationError";
}

/**
 * `transfers.send` could not learn whether the transfer was made: every attempt ended without an answer and the
 * lookup by `uniqueReference` found nothing. Send again later with the same `unique_reference` (Nuvion refuses a
 * second transfer with it), never with a new one.
 */
export class TransferOutcomeUnknownError extends NuvionError {
  override name = "TransferOutcomeUnknownError";
  constructor(
    readonly uniqueReference: string,
    options?: { cause?: unknown },
  ) {
    super(
      `Could not confirm the transfer ${uniqueReference}. Send it again later with the same unique_reference, never a new one.`,
      options,
    );
  }
}

/**
 * The `unique_reference` given to `transfers.send` already belongs to a transfer with a different account, amount,
 * currency or payment type. That is a bug in the caller: one reference per payment. The existing transfer is on
 * `transfer`.
 */
export class TransferReferenceConflictError extends NuvionError {
  override name = "TransferReferenceConflictError";
  constructor(readonly transfer: Transfer) {
    super(`The unique_reference ${transfer.unique_reference} is already used by a different transfer.`);
  }
}
