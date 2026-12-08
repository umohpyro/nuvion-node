import { id, type NuvionClient } from "./client.js";
import type * as T from "./types.js";

type Q = T.EntityScoped;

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
      body: Object.keys(params).length ? params : undefined,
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
}

export class BankCodes {
  constructor(private readonly c: NuvionClient) {}
  /** The banks of a country (ISO 3166 alpha-2, such as `"NG"`), with the codes a bank payment detail needs. */
  get(country: string) {
    return this.c.request<T.BankCode[]>("GET", `/bank-codes/${id(country)}`);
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
      body: Object.keys(params).length ? params : undefined,
    });
  }
  /** Delivery attempts, newest first. Filters: `entity_webhook_id`, `event_id`, `created_from`, `created_to`. */
  logs(query: T.ListParams = {}) {
    return this.c.list<T.WebhookLog>("/webhook-logs", query);
  }
  allLogs(query: T.ListParams = {}) {
    return this.c.paginate<T.WebhookLog>("/webhook-logs", query);
  }
}
