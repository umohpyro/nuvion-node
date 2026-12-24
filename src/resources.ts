import { id, type NuvionClient } from "./client.js";
import {
  NuvionApiError,
  NuvionConnectionError,
  TransferOutcomeUnknownError,
  TransferReferenceConflictError,
} from "./errors.js";
import type * as T from "./types.js";

type Q = T.EntityScoped;

/** A body only when there is something in it. */
const optional = (params: object) => (Object.keys(params).length ? params : undefined);

/** Accounts and their balances (`balance.available`, `balance.current`, in the smallest unit). */
export class Accounts {
  constructor(private readonly c: NuvionClient) {}
  /** The answer holds the new account under `account`. */
  create(params: T.AccountCreateParams) {
    return this.c.request<{ account: T.Account }>("POST", "/accounts", { body: params });
  }
  get(accountId: string, query: Q = {}) {
    return this.c.request<T.AccountWithSummary>("GET", `/accounts/${id(accountId)}`, { query });
  }
  list(query: T.ListParams = {}) {
    return this.c.list<T.Account>("/accounts", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Account>("/accounts", query);
  }
  /** Nuvion answers with the account as it was before the change; `get` it to read the new values. */
  update(accountId: string, params: T.AccountUpdateParams) {
    return this.c.request<{ account: T.Account }>("PATCH", `/accounts/${id(accountId)}`, { body: params });
  }
  /** One month, or a range within one month. The next page's cursor is `pagination.next_cursor`. */
  statements(accountId: string, query: T.StatementParams = {}) {
    return this.c.request<T.Statement>("GET", `/accounts/${id(accountId)}/statements`, { query });
  }
  /**
   * The balance must be zero first; Nuvion answers 500 otherwise. Cards on the account stay active. `entity_id` goes
   * in the body: Nuvion ignores it in the query on a DELETE.
   */
  delete(accountId: string, params: Q = {}) {
    return this.c.request<{ account: T.Account }>("DELETE", `/accounts/${id(accountId)}`, { body: optional(params) });
  }
}

/**
 * The bank coordinates (or wallet address) of an account, for payers to send money to directly. Each account holds
 * one set, bound for good once created.
 */
export class AccountDetailsResource {
  constructor(private readonly c: NuvionClient) {}
  /** The answer holds the details under `account_details`; they start `pending` and become `active`. */
  create(params: T.AccountDetailsCreateParams) {
    return this.c.request<{ account_details: T.AccountDetails }>("POST", "/account-details", { body: params });
  }
  /** The answer holds them under `account_detail`, with the entity and the account. */
  get(accountDetailsId: string, query: Q = {}) {
    return this.c.request<{ account_detail: T.AccountDetails; [key: string]: unknown }>(
      "GET",
      `/account-details/${id(accountDetailsId)}`,
      { query },
    );
  }
  /**
   * One page, filtered by `account_id` or `status`. This list sends no `next_cursor`, so there is no `all()`: ask for
   * up to 100 with `limit`, or filter by `account_id`.
   */
  list(query: T.ListParams = {}) {
    return this.c.list<T.AccountDetails>("/account-details", query);
  }
}

/**
 * The people and businesses an entity pays. Creating one is not deduplicated by Nuvion, so it is sent once and a
 * failure without an answer leaves you to check the list before creating another.
 */
export class Counterparties {
  constructor(private readonly c: NuvionClient) {}
  create(params: T.CounterpartyCreateParams) {
    return this.c.request<T.Counterparty>("POST", "/counterparties", { body: params });
  }
  get(counterpartyId: string, query: Q = {}) {
    return this.c.request<T.Counterparty>("GET", `/counterparties/${id(counterpartyId)}`, { query });
  }
  list(query: T.ListParams = {}) {
    return this.c.list<T.Counterparty>("/counterparties", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Counterparty>("/counterparties", query);
  }
  update(counterpartyId: string, params: T.CounterpartyUpdateParams) {
    return this.c.request<T.Counterparty>("PATCH", `/counterparties/${id(counterpartyId)}`, { body: params });
  }
  /**
   * Cannot be undone through the API. Nuvion still accepts transfers to an inactive counterparty, so check its
   * `status` before you pay it.
   */
  deactivate(counterpartyId: string, params: Q = {}) {
    return this.c.request<T.Counterparty>("POST", `/counterparties/${id(counterpartyId)}/deactivate`, {
      body: optional(params),
    });
  }
  /** Oldest first, 20 a page. Filters: `scheme`, `currency`, `country`, `account_number`. */
  paymentDetails(counterpartyId: string, query: T.ListParams = {}) {
    return this.c.list<T.PaymentDetail>(`/counterparties/${id(counterpartyId)}/payment-details`, query);
  }
  allPaymentDetails(counterpartyId: string, query: T.ListParams = {}) {
    return this.c.paginate<T.PaymentDetail>(`/counterparties/${id(counterpartyId)}/payment-details`, query);
  }
}

/** Where a counterparty is paid: a bank account, a mobile money number, a wallet, or a Nuvion account (book transfer). */
export class PaymentDetails {
  constructor(private readonly c: NuvionClient) {}
  create(params: T.PaymentDetailCreateParams) {
    return this.c.request<T.PaymentDetail>("POST", "/payment-details", { body: params });
  }
  get(paymentDetailId: string, query: Q = {}) {
    return this.c.request<T.PaymentDetail>("GET", `/payment-details/${id(paymentDetailId)}`, { query });
  }
  update(paymentDetailId: string, params: Partial<T.PaymentDetailCreateParams>) {
    return this.c.request<T.PaymentDetail>("PATCH", `/payment-details/${id(paymentDetailId)}`, { body: params });
  }
}

/** A rate held for a short time (`quote.valid_for` seconds), to pass to a transfer as `fx_quote_id`. */
export class FxQuotes {
  constructor(private readonly c: NuvionClient) {}
  create(params: T.FxQuoteCreateParams) {
    return this.c.request<T.FxQuote>("POST", "/fx-quotes", { body: params });
  }
  get(quoteId: string, query: Q = {}) {
    return this.c.request<T.FxQuote>("GET", `/fx-quotes/${id(quoteId)}`, { query });
  }
}

/** Money out of (and, for reading, into) the entity's accounts. */
export class Transfers {
  constructor(private readonly c: NuvionClient) {}
  /**
   * Sends money: `payment_type` picks the rail (`bank-transfer`, `momo-transfer`, `stablecoin-transfer`,
   * `book-transfer`). Sent once and never retried. If it fails with no answer, or with a 5xx, look it up with
   * `list({ unique_reference })` before sending again; resending the same `unique_reference` returns a 409.
   */
  create(params: T.TransferCreateParams) {
    return this.c.request<T.Transfer>("POST", "/transfers", { body: params });
  }
  /**
   * Sends money at most once, and finds out what happened when the answer is lost. Prefer it to `create`.
   *
   * - No answer, a timeout, a 429 or a 5xx: sends again with the same `unique_reference`, up to `attempts` times
   *   with backoff. Nuvion refuses a second transfer with a reference it has seen, so this cannot pay twice.
   * - A 409 for that reference: returns the transfer that already has it, if its account, amount, currency and
   *   payment type match; otherwise throws `TransferReferenceConflictError`.
   * - Still no answer after the last attempt: looks the reference up, returns the transfer if it exists, and
   *   otherwise throws `TransferOutcomeUnknownError`.
   * - Any other error (a 4xx refusal) is thrown as it came, and nothing was sent.
   *
   * The transfer it returns may be one that already failed: check `status`. Use a new `unique_reference` for each
   * payment and save it before calling.
   */
  async send(params: T.TransferCreateParams, options: { attempts?: number } = {}): Promise<T.Transfer> {
    const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.create(params);
      } catch (e) {
        const unknown = e instanceof NuvionConnectionError || (e instanceof NuvionApiError && e.isOutcomeUnknown);
        const duplicate = e instanceof NuvionApiError && e.isDuplicate;
        if (!unknown && !duplicate) throw e;
        if (unknown && attempt < attempts) {
          await this.c.backoff(attempt);
          continue;
        }
        let found: T.Transfer | undefined;
        try {
          found = await this.#byReference(params);
        } catch (lookup) {
          if (duplicate) throw e;
          throw new TransferOutcomeUnknownError(params.unique_reference, { cause: lookup });
        }
        if (found) {
          const same =
            found.account_id === params.account_id &&
            found.amount === params.amount &&
            found.currency === params.currency &&
            (found.payment_type ?? params.payment_type) === params.payment_type;
          if (!same) throw new TransferReferenceConflictError(found);
          return found;
        }
        if (duplicate) throw e;
        throw new TransferOutcomeUnknownError(params.unique_reference, { cause: e });
      }
    }
  }
  async #byReference(params: T.TransferCreateParams): Promise<T.Transfer | undefined> {
    const query: T.ListParams = { unique_reference: params.unique_reference, limit: 10 };
    if (params.entity_id) query.entity_id = params.entity_id;
    const page = await this.list(query);
    return (page.data ?? []).find((t) => t.unique_reference === params.unique_reference && t.type !== "inflow");
  }
  /** Also takes the id of an inflow, such as the `id` in an `inflows.completed` webhook. */
  get(transferId: string, query: Q & { include_details?: boolean } = {}) {
    return this.c.request<T.Transfer>("GET", `/transfers/${id(transferId)}`, { query });
  }
  /** Filters include `type` (`inflow`, `outflow`), `status`, `account_id` and `unique_reference`. */
  list(query: T.ListParams = {}) {
    return this.c.list<T.Transfer>("/transfers", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Transfer>("/transfers", query);
  }
}

/**
 * Collect money into an account: `open-banking` (returns a hosted `checkout_url`), `momo`, `interac` and `crypto`.
 * A create is sent once and never retried: if it fails with no answer, list sessions before creating another.
 */
export class FundingSessions {
  constructor(private readonly c: NuvionClient) {}
  create(params: T.FundingSessionCreateParams) {
    return this.c.request<T.FundingSession>("POST", "/funding-sessions", { body: params });
  }
  get(sessionId: string, query: Q = {}) {
    return this.c.request<T.FundingSession>("GET", `/funding-sessions/${id(sessionId)}`, { query });
  }
  list(query: T.ListParams = {}) {
    return this.c.list<T.FundingSession>("/funding-sessions", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.FundingSession>("/funding-sessions", query);
  }
  /**
   * Interac only: asks Nuvion to check with the bank, so the session moves on. A session that has already settled or
   * failed answers 400 `error_funding_request_not_pending`. Pass `meta.security_answer` when Nuvion asks a security
   * question. Untested in the sandbox.
   */
  update(sessionId: string, params: Q & { meta?: { security_answer?: string } } = {}) {
    return this.c.request<T.FundingSession>("PATCH", `/funding-sessions/${id(sessionId)}`, {
      body: optional(params),
    });
  }
}

/** The entity behind the key, and the child entities it created. */
export class Entities {
  constructor(private readonly c: NuvionClient) {}
  /** The path id picks the entity; no `entity_id` query is needed. */
  get(entityId: string) {
    return this.c.request<T.EntityWithProfile>("GET", `/entities/${id(entityId)}`);
  }
  /** Filters: `name`, `type`. */
  list(query: T.ListParams = {}) {
    return this.c.list<T.Entity>("/entities", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Entity>("/entities", query);
  }
  /** A child individual entity. See the Nuvion reference for the profile fields. */
  createIndividual(params: Record<string, unknown>) {
    return this.c.request<Record<string, unknown>>("POST", "/individual-entities", { body: params });
  }
  /** Untested in the sandbox. */
  updateIndividual(entityId: string, params: Record<string, unknown>) {
    return this.c.request<Record<string, unknown>>("PATCH", `/individual-entities/${id(entityId)}`, { body: params });
  }
  /** A child business entity. See the Nuvion reference for the profile fields. */
  createBusiness(params: Record<string, unknown>) {
    return this.c.request<Record<string, unknown>>("POST", "/business-entities", { body: params });
  }
  /** Untested in the sandbox. */
  updateBusiness(entityId: string, params: Record<string, unknown>) {
    return this.c.request<Record<string, unknown>>("PATCH", `/business-entities/${id(entityId)}`, { body: params });
  }
  /** What is still missing before an entity can be submitted for review. */
  onboardingProgress(entityId: string) {
    id(entityId);
    return this.c.request<Record<string, unknown>>("GET", "/onboarding-progress", { query: { entity_id: entityId } });
  }
  /** Sends an `incomplete` entity for KYC or KYB review. */
  submitForReview(entityId: string) {
    id(entityId);
    return this.c.request<{ entity: T.Entity }>("POST", "/onboarding-submissions", { body: { entity_id: entityId } });
  }
}

export class BankCodes {
  constructor(private readonly c: NuvionClient) {}
  /** The banks of a country (ISO 3166 alpha-2, such as `"NG"`), with the codes a bank payment detail needs. */
  get(country: string) {
    return this.c.request<T.BankCode[]>("GET", `/bank-codes/${id(country)}`);
  }
}

/** Requests for information: what Nuvion needs before it can continue onboarding or a held payment. */
export class Rfis {
  constructor(private readonly c: NuvionClient) {}
  get(rfiId: string, query: Q = {}) {
    return this.c.request<T.Rfi>("GET", `/rfis/${id(rfiId)}`, { query });
  }
  /** Newest first. Filters: `status`, `resource_type`, `resource_id`, `group_id`. */
  list(query: T.ListParams = {}) {
    return this.c.list<T.Rfi>("/rfis", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Rfi>("/rfis", query);
  }
  /** Answers an `open` request and moves it to `submitted`. Upload any files with `documents.upload` first. */
  respond(rfiId: string, params: T.RfiRespondParams) {
    return this.c.request<T.Rfi>("PATCH", `/rfis/${id(rfiId)}`, { body: params });
  }
}

export class Cards {
  constructor(private readonly c: NuvionClient) {}
  /**
   * A single-use card. Each call debits a creation fee and is not idempotent: after a failure, `list` the account's
   * cards before you try again.
   */
  createDisposable(params: T.CardCreateParams) {
    return this.c.request<T.Card>("POST", "/disposable-cards", { body: params });
  }
  /** A reusable card. Fee and retry rules as for `createDisposable`. */
  createVirtual(params: T.CardCreateParams) {
    return this.c.request<T.Card>("POST", "/virtual-cards", { body: params });
  }
  /** The fee, in the smallest unit, to create a card from this account. */
  creationFee(accountId: string, query: Q & { currency: string }) {
    return this.c.request<{ fee: number; currency: string }>("GET", `/card-creation-fee/${id(accountId)}`, { query });
  }
  /** Newest first, under `cards` with `pagination`. Filter: `account_id`. */
  list(query: T.ListParams = {}) {
    return this.c.request<{ cards: T.Card[]; pagination: T.Pagination }>("GET", "/cards", { query });
  }
  // shortcut: Nuvion's later card pages come back empty, so ask for the most one page holds; more than 100 cards
  // need a filter by `account_id` until that is fixed.
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Card>("/cards", { limit: 100, ...query });
  }
  /** The answer holds the card `number` and `cvv`: never log or store them. */
  get(cardId: string, query: Q = {}) {
    return this.c.request<T.Card>("GET", `/card-details/${id(cardId)}`, { query });
  }
  /** Under `payments` with `pagination`. */
  transactions(cardId: string, query: T.ListParams = {}) {
    return this.c.request<{ payments: T.CardTransaction[]; pagination: T.Pagination }>("GET", `/card-transactions/${id(cardId)}`, {
      query,
    });
  }
  allTransactions(cardId: string, query: T.ListParams = {}) {
    return this.c.paginate<T.CardTransaction>(`/card-transactions/${id(cardId)}`, query);
  }
  freeze(cardId: string, params: Q = {}) {
    return this.c.request<T.Card>("PATCH", `/card-details/${id(cardId)}/freeze`, { body: optional(params) });
  }
  unfreeze(cardId: string, params: Q = {}) {
    return this.c.request<T.Card>("PATCH", `/card-details/${id(cardId)}/unfreeze`, { body: optional(params) });
  }
  /** Moves the card to another account of the same entity. */
  reassign(cardId: string, params: Q & { account_id: string }) {
    return this.c.request<T.Card>("PATCH", `/cards/${id(cardId)}/account`, { body: params });
  }
  /** Cannot be undone. */
  delete(cardId: string, params: Q = {}) {
    return this.c.request<unknown>("DELETE", `/card-details/${id(cardId)}`, { body: optional(params) });
  }
}

/**
 * The account that funds just-in-time card transactions. Beta, sandbox only, one per business. Read it with
 * `accounts.get`.
 */
export class CardFundingAccount {
  constructor(private readonly c: NuvionClient) {}
  create(params: T.CardFundingAccountCreateParams) {
    return this.c.request<{ account: T.Account }>("POST", "/card-funding-account", { body: params });
  }
  update(accountId: string, params: Partial<Omit<T.CardFundingAccountCreateParams, "currency">>) {
    return this.c.request<{ account: T.Account }>("PATCH", `/card-funding-account/${id(accountId)}`, { body: params });
  }
}

export class BusinessCategories {
  constructor(private readonly c: NuvionClient) {}
  /** Every category in one answer (about 80 KB), so cache it. Filters: `code`, `search`. */
  list(query: { code?: string; search?: string } = {}) {
    return this.c.request<T.BusinessCategory[]>("GET", "/business-categories", { query });
  }
}

export class Documents {
  constructor(private readonly c: NuvionClient) {}
  /** The same file for the same entity and `key` returns the existing document. Its id is `document.id`. */
  upload(params: T.DocumentUploadParams) {
    return this.c.request<T.DocumentUpload>("POST", "/documents", { body: params });
  }
}

/** Webhook endpoints (`/entity-webhooks`) and their delivery logs. To check an incoming event, use `verifyWebhook`. */
export class Webhooks {
  constructor(private readonly c: NuvionClient) {}
  /** The answer carries `secret` this one time. */
  create(params: T.WebhookCreateParams) {
    return this.c.request<T.Webhook>("POST", "/entity-webhooks", { body: params });
  }
  get(webhookId: string, query: Q = {}) {
    return this.c.request<T.Webhook>("GET", `/entity-webhooks/${id(webhookId)}`, { query });
  }
  list(query: T.ListParams = {}) {
    return this.c.list<T.Webhook>("/entity-webhooks", query);
  }
  all(query: T.ListParams = {}) {
    return this.c.paginate<T.Webhook>("/entity-webhooks", query);
  }
  update(webhookId: string, params: Partial<T.WebhookCreateParams> & { status?: string; rotate_secret?: boolean }) {
    return this.c.request<T.Webhook>("PATCH", `/entity-webhooks/${id(webhookId)}`, { body: params });
  }
  /** `entity_id` goes in the body: Nuvion ignores it in the query on a DELETE and uses the key's own entity. */
  delete(webhookId: string, params: Q = {}) {
    return this.c.request<unknown>("DELETE", `/entity-webhooks/${id(webhookId)}`, {
      body: optional(params),
    });
  }
  /** One test delivery to an endpoint. Nuvion's answer is the delivery log. */
  test(params: T.WebhookTestParams) {
    return this.c.request<T.WebhookLog>("POST", "/webhook-tests", { body: params });
  }
  /** Delivery attempts, newest first. Filters: `entity_webhook_id`, `event_id`, `created_from`, `created_to`. */
  logs(query: T.ListParams = {}) {
    return this.c.list<T.WebhookLog>("/webhook-logs", query);
  }
  allLogs(query: T.ListParams = {}) {
    return this.c.paginate<T.WebhookLog>("/webhook-logs", query);
  }
}
