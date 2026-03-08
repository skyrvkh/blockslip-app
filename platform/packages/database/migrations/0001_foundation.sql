CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS invoice;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS accounting;

CREATE TABLE IF NOT EXISTS platform.organizations (
  id uuid PRIMARY KEY,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 160),
  profile text NOT NULL DEFAULT 'sandbox_testnet' CHECK (profile = 'sandbox_testnet'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS platform.users (
  id uuid PRIMARY KEY,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 160),
  fictional boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS platform.organization_memberships (
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  user_id uuid NOT NULL REFERENCES platform.users(id),
  role text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'removed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, user_id, role)
);

CREATE TABLE IF NOT EXISTS invoice.invoices (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  seller_user_id uuid NOT NULL REFERENCES platform.users(id),
  invoice_number text NOT NULL CHECK (char_length(invoice_number) BETWEEN 1 AND 80),
  buyer_hash bytea NOT NULL CHECK (octet_length(buyer_hash) = 32),
  document_hash bytea NOT NULL CHECK (octet_length(document_hash) = 32),
  metadata_hash bytea NOT NULL CHECK (octet_length(metadata_hash) = 32),
  asset_code text NOT NULL CHECK (char_length(asset_code) BETWEEN 1 AND 12),
  asset_contract text NOT NULL CHECK (char_length(asset_contract) BETWEEN 16 AND 128),
  invoice_amount numeric(38,0) NOT NULL CHECK (invoice_amount > 0),
  due_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('draft','submitted','verified','rejected','offer_made','offer_accepted','funded','advanced','repaid','past_due','defaulted','settled','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id, invoice_number),
  UNIQUE (organization_id, document_hash)
);

CREATE INDEX IF NOT EXISTS invoices_tenant_state_created_idx ON invoice.invoices (organization_id, state, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS invoices_tenant_due_idx ON invoice.invoices (organization_id, due_at, id) WHERE state IN ('verified','offer_made','offer_accepted','funded','advanced','past_due');

CREATE TABLE IF NOT EXISTS finance.financing_offers (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  asset_contract text NOT NULL,
  advance_amount numeric(38,0) NOT NULL CHECK (advance_amount > 0),
  funder_repayment_amount numeric(38,0) NOT NULL CHECK (funder_repayment_amount >= advance_amount),
  platform_fee_amount numeric(38,0) NOT NULL CHECK (platform_fee_amount >= 0),
  expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('active','accepted','withdrawn','expired','superseded')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS offers_invoice_state_idx ON finance.financing_offers (invoice_id, state, expires_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS one_accepted_offer_per_invoice_idx ON finance.financing_offers (invoice_id) WHERE state = 'accepted';

CREATE TABLE IF NOT EXISTS accounting.ledger_events (
  id uuid PRIMARY KEY,
  network text NOT NULL CHECK (network IN ('local','testnet')),
  ledger_sequence bigint NOT NULL CHECK (ledger_sequence >= 0),
  transaction_hash text NOT NULL,
  event_index integer NOT NULL CHECK (event_index >= 0),
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL,
  indexed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (network, transaction_hash, event_index)
);

CREATE INDEX IF NOT EXISTS ledger_events_replay_idx ON accounting.ledger_events (network, ledger_sequence, event_index);

CREATE TABLE IF NOT EXISTS accounting.journal_entries (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  transaction_hash text,
  account_code text NOT NULL,
  asset_contract text NOT NULL,
  debit numeric(38,0) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(38,0) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  effective_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((debit = 0 AND credit > 0) OR (credit = 0 AND debit > 0))
);

CREATE INDEX IF NOT EXISTS journal_tenant_effective_idx ON accounting.journal_entries (organization_id, effective_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS platform.outbox (
  id uuid PRIMARY KEY,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

CREATE INDEX IF NOT EXISTS outbox_unpublished_idx ON platform.outbox (occurred_at, id) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS platform.idempotency_records (
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  idempotency_key text NOT NULL,
  request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
  status text NOT NULL CHECK (status IN ('reserved','completed','failed')),
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, idempotency_key)
);
