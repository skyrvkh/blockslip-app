ALTER TABLE stellar.invoice_contracts
  ADD COLUMN execution_mode text NOT NULL DEFAULT 'deterministic_legacy' CHECK (execution_mode IN ('deterministic_legacy','soroban')),
  ADD COLUMN factory_contract_address text,
  ADD COLUMN deployment_salt bytea CHECK (deployment_salt IS NULL OR octet_length(deployment_salt)=32),
  ADD COLUMN contract_version text;

CREATE INDEX invoice_contracts_execution_idx
  ON stellar.invoice_contracts(execution_mode, network, state, updated_at DESC, id DESC);

CREATE TABLE stellar.network_assets (
  network text PRIMARY KEY CHECK (network IN ('local','testnet')),
  asset_code text NOT NULL CHECK (asset_code='BUSDCT'),
  issuer_address text NOT NULL,
  distributor_address text NOT NULL,
  sac_contract_address text NOT NULL,
  decimals integer NOT NULL CHECK (decimals=7),
  fictional boolean NOT NULL DEFAULT true CHECK (fictional),
  redeemable boolean NOT NULL DEFAULT false CHECK (NOT redeemable),
  status text NOT NULL CHECK (status IN ('planned','ready','retired')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE stellar.network_deployments (
  network text PRIMARY KEY CHECK (network IN ('local','testnet')),
  invoice_wasm_hash bytea NOT NULL CHECK (octet_length(invoice_wasm_hash)=32),
  factory_wasm_hash bytea NOT NULL CHECK (octet_length(factory_wasm_hash)=32),
  factory_contract_address text NOT NULL,
  platform_treasury_address text NOT NULL,
  servicer_address text NOT NULL,
  contract_version text NOT NULL,
  fictional boolean NOT NULL DEFAULT true CHECK (fictional),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE stellar.chain_intents (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  actor_user_id uuid NOT NULL REFERENCES platform.users(id),
  actor_wallet_binding_id uuid NOT NULL REFERENCES platform.wallet_bindings(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  invoice_contract_id uuid REFERENCES stellar.invoice_contracts(id),
  action text NOT NULL CHECK (action IN ('create_and_submit','verify','reject','make_offer','accept_offer','fund_and_advance','repay')),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  contract_address text NOT NULL,
  input_commitment bytea NOT NULL CHECK (octet_length(input_commitment)=32),
  unsigned_envelope_hash bytea NOT NULL CHECK (octet_length(unsigned_envelope_hash)=32),
  unsigned_xdr text NOT NULL,
  simulation_ledger bigint NOT NULL CHECK (simulation_ledger>=0),
  valid_until_ledger bigint NOT NULL CHECK (valid_until_ledger>simulation_ledger),
  state text NOT NULL CHECK (state IN ('prepared','signed','submitted','confirmed','indexed','expired','rejected','unknown')),
  idempotency_key text NOT NULL,
  transaction_hash text,
  failure_code text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  signed_at timestamptz,
  submitted_at timestamptz,
  confirmed_at timestamptz,
  indexed_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id,idempotency_key),
  CHECK (state='prepared' OR signed_at IS NOT NULL),
  CHECK (state NOT IN ('submitted','confirmed','indexed') OR submitted_at IS NOT NULL),
  CHECK (state NOT IN ('confirmed','indexed') OR (transaction_hash IS NOT NULL AND confirmed_at IS NOT NULL)),
  CHECK (state<>'indexed' OR indexed_at IS NOT NULL)
);
CREATE UNIQUE INDEX chain_intents_transaction_hash_idx ON stellar.chain_intents(network,transaction_hash) WHERE transaction_hash IS NOT NULL;
CREATE INDEX chain_intents_poll_idx ON stellar.chain_intents(network,state,updated_at,id) WHERE state IN ('submitted','unknown');
CREATE INDEX chain_intents_invoice_idx ON stellar.chain_intents(invoice_id,created_at DESC,id DESC);

CREATE TABLE stellar.intent_signed_envelopes (
  intent_id uuid PRIMARY KEY REFERENCES stellar.chain_intents(id) ON DELETE CASCADE,
  ciphertext bytea NOT NULL,
  iv bytea NOT NULL CHECK (octet_length(iv)=12),
  auth_tag bytea NOT NULL CHECK (octet_length(auth_tag)=16),
  expires_at timestamptz NOT NULL
);

CREATE TABLE stellar.indexer_cursors (
  network text NOT NULL CHECK (network IN ('local','testnet')),
  contract_version text NOT NULL,
  event_cursor text NOT NULL,
  ledger_sequence bigint NOT NULL DEFAULT 0 CHECK (ledger_sequence>=0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(network,contract_version)
);

CREATE TABLE stellar.indexed_contract_events (
  id uuid PRIMARY KEY,
  network text NOT NULL CHECK (network IN ('local','testnet')),
  contract_address text NOT NULL,
  contract_version text NOT NULL,
  ledger_sequence bigint NOT NULL CHECK (ledger_sequence>=0),
  transaction_hash text NOT NULL,
  event_index integer NOT NULL CHECK (event_index>=0),
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  event_cursor text NOT NULL,
  indexed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(network,transaction_hash,event_index)
);
CREATE INDEX indexed_contract_events_replay_idx ON stellar.indexed_contract_events(network,contract_version,ledger_sequence,event_index);

CREATE TABLE stellar.indexer_failures (
  id uuid PRIMARY KEY,
  network text NOT NULL CHECK (network IN ('local','testnet')),
  transaction_hash text,
  event_cursor text,
  failure_code text NOT NULL,
  detail jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts>=1),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX indexer_failures_open_idx ON stellar.indexer_failures(network,created_at DESC,id DESC) WHERE resolved_at IS NULL;

ALTER TABLE accounting.ledger_events
  ADD COLUMN execution_mode text NOT NULL DEFAULT 'deterministic_legacy' CHECK (execution_mode IN ('deterministic_legacy','soroban')),
  ADD COLUMN contract_address text;
CREATE INDEX ledger_events_execution_idx ON accounting.ledger_events(execution_mode,network,ledger_sequence,event_index);
