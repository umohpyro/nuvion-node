/**
 * Types for the records and parameters this release covers. Records list the fields the SDK and its callers rely on;
 * Nuvion sends more, which stay readable through the index signature.
 */

/** Any other field Nuvion sends or accepts. */
type More = { [key: string]: unknown };

/** Pass `entity_id` to act for a direct child entity: in the query for reads, in the body for writes. */
export interface EntityScoped {
  entity_id?: string;
}

export interface ListParams extends EntityScoped {
  /** 1 to 100. Default 20. */
  limit?: number;
  cursor?: string;
  [filter: string]: string | number | boolean | undefined;
}

export interface Pagination {
  has_next: boolean;
  has_previous: boolean;
  limit: number;
  next_cursor?: string | null;
  previous_cursor?: string | null;
  [key: string]: unknown;
}

/** A list call's `data`: records under `data`, cursors under `meta.pagination`. */
export interface Page<T> {
  data: T[];
  meta: { pagination: Pagination; [key: string]: unknown };
}

export interface Balance {
  /** Smallest currency unit. */
  available: number;
  current: number;
  [key: string]: unknown;
}

export interface Account extends More {
  id: string;
  entity_id: string;
  type: string;
  currency: string;
  display_name?: string;
  nuvion_ban?: string;
  balance: Balance;
  created: number;
  updated: number;
}

/** `GET /accounts/{id}`: the account, with its entity and account details. */
export interface AccountWithSummary extends More {
  account: Account;
  entity?: { id: string; name: string; type: string; [key: string]: unknown };
  account_details?: AccountDetails[];
}

export interface AccountCreateParams extends EntityScoped, More {
  type: string;
  /** Uppercase, such as `"USD"`. */
  currency: string;
  display_name?: string;
}

export interface AccountUpdateParams extends EntityScoped, More {
  display_name?: string;
  meta?: Record<string, unknown>;
  config?: { is_overdraftable?: boolean; overdraft_limit?: number };
  status?: "active" | "inactive";
}

export interface StatementParams extends EntityScoped {
  year?: number;
  month?: number;
  /** `YYYY-MM-DD` or ISO 8601, in the same calendar month as `end_date`. */
  start_date?: string;
  end_date?: string;
  limit?: number;
  /** `data.pagination.next_cursor` from the previous statement page. */
  cursor?: string;
  include_pending?: boolean;
}

export interface Statement extends More {
  account_id: string;
  account_currency: string;
  period: { start_date: string; end_date: string };
  balances: Record<string, number>;
  transactions: Array<Record<string, unknown>>;
  /** Statements page under `data.pagination`, not `data.meta.pagination`. */
  pagination: Pagination;
}

export interface AccountDetails extends More {
  id: string;
  account_id: string;
  entity_id: string;
  status: string;
  currency: string;
  account_number?: string;
  beneficiary_name?: string;
}

export interface AccountDetailsCreateParams extends EntityScoped, More {
  account_id: string;
  /** For a stablecoin account. */
  asset_type?: string;
  chain?: string;
}

export interface Counterparty extends More {
  id: string;
  entity_id: string;
  type: "individual" | "business";
  nickname?: string;
  status: string;
  profile: Record<string, unknown>;
}

export interface Address {
  line1: string;
  city: string;
  country: string;
  state_or_province?: string;
  postal_code?: string;
  [key: string]: unknown;
}

export type CounterpartyCreateParams = EntityScoped &
  More & {
    nickname?: string;
    meta?: Record<string, unknown>;
  } & (
    | {
        type: "individual";
        profile: { first_name: string; last_name: string; relationship: string; email: string; address: Address; [key: string]: unknown };
      }
    | {
        type: "business";
        profile: { legal_name: string; relationship: string; email: string; registered_address: Address; [key: string]: unknown };
      }
  );

export interface CounterpartyUpdateParams extends EntityScoped, More {
  nickname?: string;
  profile?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

export interface PaymentDetail extends More {
  id: string;
  payment_method: string;
  currency: string;
  counterparty_id: string;
  account_holder_name: string;
}

export interface PaymentDetailCreateParams extends EntityScoped, More {
  /** `bank-transfer`, `momo-transfer`, `stablecoin-transfer`, `book-transfer` or `wallet-transfer` (Zelle, Alipay). */
  payment_method: string;
  /** Zelle: an email address, or a phone number as `+1` and 10 digits. */
  wallet_identifier?: string;
  wallet_identifier_type?: "email" | "phone";
  currency: string;
  account_holder_name: string;
  counterparty_id: string;
  country?: string;
  scheme?: string;
  account_number?: string;
  sort_code?: string;
  iban?: string;
  bank_code?: string;
  phone_number?: string;
  wallet_address?: string;
  blockchain_network?: string;
}

export interface FxQuote extends More {
  id: string;
  from: string;
  to: string;
  amount_from: number;
  amount_to: number;
  rate: number;
  quote: { status: string; expires_at: number; valid_for: number; used_at: number | null; used_in_payment_id: string | null };
}

export interface FxQuoteCreateParams extends EntityScoped {
  from_currency: string;
  to_currency: string;
  /** Send one of `amount_from` or `amount_to`, in the smallest unit. */
  amount_from?: number;
  amount_to?: number;
  account_id?: string;
}

export type PaymentType = "bank-transfer" | "momo-transfer" | "stablecoin-transfer" | "book-transfer" | "wallet-transfer";

export interface Transfer extends More {
  id: string;
  amount: number;
  currency: string;
  unique_reference: string;
  account_id: string;
  entity_id: string;
  /** Such as `new`, `pending`, `successful`, `failed`. */
  status: string;
  status_reason?: string;
  type: "inflow" | "outflow" | string;
  payment_type: string;
  narration?: string;
  /** Unix milliseconds. */
  created: number;
  updated: number;
}

export interface TransferCreateParams extends EntityScoped, More {
  account_id: string;
  counterparty_id: string;
  payment_detail_id: string;
  /** Integer, smallest unit. */
  amount: number;
  currency: string;
  payment_type: PaymentType;
  narration: string;
  /** At most 100 characters. The only idempotency control: a reused one returns 409. */
  unique_reference: string;
  fx_quote_id?: string;
  meta?: Record<string, unknown>;
}

export interface FundingSession extends More {
  id: string;
  /** Such as `pending`, `awaiting_user`, `settled`, `failed`, `expired`, `cancelled`. */
  status: string;
  amount: number;
  currency: string;
  account_id: string;
  unique_reference: string;
  checkout_url?: string;
  created: number;
  updated: number;
}

export interface FundingSessionCreateParams extends EntityScoped, More {
  account_id: string;
  /** Integer, smallest unit. */
  amount: number;
  unique_reference: string;
  /** `open-banking`, `momo`, `interac` or `crypto`. */
  funding_type?: string;
  currency?: string;
  country_code?: string;
  /** HTTPS; required for open banking and crypto. */
  redirect_url?: string;
  narration?: string;
  meta?: Record<string, unknown>;
}

export interface Entity extends More {
  id: string;
  type: "individual" | "business";
  name: string;
  status: string;
  parent_entity?: string;
}

/** `GET /entities/{id}`: the entity, with its person or business record, addresses and documents. */
export interface EntityWithProfile extends More {
  entity: Entity;
}

export interface Webhook extends More {
  id: string;
  entity_id: string;
  url: string;
  status: string;
  enabled_events: Record<string, unknown>;
  /** Only in the answer to `create` (or a `rotate_secret` update). Store it: Nuvion never shows it again. */
  secret?: string;
}

export interface WebhookCreateParams extends EntityScoped, More {
  /** HTTPS. */
  url: string;
  /** Required by Nuvion, in seconds. */
  expires_in: number;
  /** `{ all: true }`, or groups such as `{ inflows: { completed: true } }`. */
  enabled_events: Record<string, unknown>;
  description?: string;
}

export interface WebhookLog extends More {
  id: string;
  event_id: string;
  entity_webhook_id: string;
  url: string;
  request: { headers: Record<string, string>; body: unknown };
  response: { data: string; status: number };
}

export interface BankCode {
  bank_name: string;
  bank_code?: string;
  swift_bic?: string | null;
  bank_institution_number?: string;
  [key: string]: unknown;
}

/** A verified webhook body. */
export interface WebhookEvent<D = Record<string, any>> {
  /** `<group>.<name>`, such as `inflows.completed`. */
  event: string;
  data: D;
}

/** A stored KYC document. */
export interface KycDocument extends More {
  id: string;
  entity_id: string;
  /** Absent when none was sent. */
  key?: string;
  description: string;
  /** Links to the stored file; `back` only when `file_back` was sent. */
  urls: { main: string; back?: string };
  /** What you sent, with `uploaded_at` and `verification_status` (always `pending`: it does not track review). */
  meta: { uploaded_at: number; verification_status: string } & More;
  created: number;
  updated: number;
}

/** The answer to a document upload. */
export interface DocumentUpload extends More {
  document: KycDocument;
  entity_verification_impact: { entity_id: string } & More;
  /** Only when the upload linked an identity document to a person. */
  identity_link_result?: { person_id: string; verification_updated: boolean; previous_document_id?: string };
}

export interface Rfi extends More {
  id: string;
  entity_id: string;
  /** `information` or `document`. */
  type: string;
  /** `open`, `submitted`, `resolved`, `rejected`, `cancelled` or `expired`. */
  status: string;
  category: string;
  description: string;
  /** Fields a verification request expects in `response_fields`. */
  request_fields?: ({ name: string; type: string; required: boolean; required_sides?: string[] } & More)[];
  due_at: string | null;
  resource_type: string;
  resource_id: string;
}

/** Send an answer or `cannot_respond`, never both. */
export interface RfiRespondParams extends EntityScoped {
  information?: string;
  response_fields?: Record<string, string | number | boolean>;
  /** IDs from `documents.upload`, up to 10. */
  document_ids?: string[];
  cannot_respond?: {
    reason: "information_unavailable" | "customer_unresponsive" | "transaction_cancelled" | "relationship_ended";
    detail?: string;
  };
}

export interface DocumentUploadParams extends EntityScoped, More {
  /** Such as `identity` or `proof_of_address`; for a verification request, the field's `name`. */
  key?: string;
  /** 1 to 500 characters. */
  description: string;
  /** The file's bytes in base64. */
  file: string;
  file_back?: string;
  meta?: { file_type?: string } & More;
  link_to_identity?: { person_id: string };
}

export interface Card extends More {
  id: string;
}

export interface CardTransaction extends More {
  id: string;
}

export interface CardCreateParams extends EntityScoped, More {
  account_id: string;
  card_name: string;
  cardholder: { first_name: string; last_name: string; email: string; phone_number?: string };
  currency: string;
  expiration_month?: string;
  expiration_year?: string;
}

export interface CardFundingAccountCreateParams extends More {
  name: string;
  currency: string;
  webhook_url: string;
  balance_threshold?: number;
  contact_email?: string;
  default_decision?: "approve" | "decline";
}

export interface BusinessCategory extends More {
  code: string;
}

export interface WebhookTestParams extends EntityScoped {
  entity_webhook_id: string;
  event_group: string;
  event_name: string;
}
