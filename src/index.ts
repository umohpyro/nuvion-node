import { NuvionClient, type NuvionOptions } from "./client.js";
import { NuvionError } from "./errors.js";
import {
  AccountDetailsResource,
  Accounts,
  BankCodes,
  BusinessCategories,
  CardFundingAccount,
  Cards,
  Documents,
  Rfis,
  Counterparties,
  Entities,
  FundingSessions,
  FxQuotes,
  PaymentDetails,
  Transfers,
  Webhooks,
} from "./resources.js";
import type { WebhookEvent } from "./types.js";

export class Nuvion extends NuvionClient {
  readonly accounts = new Accounts(this);
  readonly accountDetails = new AccountDetailsResource(this);
  readonly counterparties = new Counterparties(this);
  readonly paymentDetails = new PaymentDetails(this);
  readonly fxQuotes = new FxQuotes(this);
  readonly transfers = new Transfers(this);
  readonly fundingSessions = new FundingSessions(this);
  readonly entities = new Entities(this);
  readonly bankCodes = new BankCodes(this);
  readonly webhooks = new Webhooks(this);
  readonly rfis = new Rfis(this);
  readonly documents = new Documents(this);
  readonly cards = new Cards(this);
  readonly cardFundingAccount = new CardFundingAccount(this);
  readonly businessCategories = new BusinessCategories(this);

  constructor(options: NuvionOptions) {
    super(options);
  }

  /**
   * Nuvion's current record for a verified webhook event: the transfer for `inflows.*` and `outflows.*`, the session
   * for `funding_sessions.*`, the account, account details or entity for theirs. A signature proves who sent an
   * event, not that it is current or that it is for you, so act on this record rather than on the event body.
   */
  retrieveEventRecord(event: WebhookEvent): Promise<unknown> {
    const group = String(event?.event ?? "").split(".")[0];
    // accounts.created and account_details.created nest the record one level down. Transfer events also carry an
    // `account`, a summary of the account the money moved in, so the unwrap is only for these two groups.
    const data = event?.data ?? {};
    const d = (group === "accounts" ? data.account : group === "account_details" ? data.account_details : undefined) ?? data;
    const recordId = group === "funding_sessions" ? (d.funding_session_id ?? d.id) : d.id;
    if (typeof recordId !== "string" || recordId === "")
      throw new NuvionError(`The ${event?.event} event carries no record id (a test event carries only webhook_id).`);
    const query = typeof d.entity_id === "string" ? { entity_id: d.entity_id } : {};
    switch (group) {
      case "inflows":
      case "outflows":
        return this.transfers.get(recordId, query);
      case "funding_sessions":
        return this.fundingSessions.get(recordId, query);
      case "accounts":
        return this.accounts.get(recordId, query);
      case "account_details":
        return this.accountDetails.get(recordId, query);
      case "entities":
        return this.entities.get(recordId);
      default:
        throw new NuvionError(`This release cannot fetch the record of a ${event?.event} event.`);
    }
  }
}

export { NuvionClient, HOSTS, VERSION, type Environment, type NuvionOptions, type RequestOptions } from "./client.js";
export {
  NuvionError,
  NuvionApiError,
  NuvionConnectionError,
  SignatureVerificationError,
  TransferOutcomeUnknownError,
  TransferReferenceConflictError,
  type Validation,
} from "./errors.js";
export { verifyWebhook, verifySignature, DEFAULT_TOLERANCE_SECONDS, type HeaderSource, type VerifyOptions } from "./webhook.js";
export type * from "./types.js";
