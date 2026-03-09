CREATE SCHEMA IF NOT EXISTS stellar;

CREATE TABLE stellar.invoice_contracts (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL UNIQUE REFERENCES invoice.invoices(id),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  wasm_hash bytea NOT NULL CHECK (octet_length(wasm_hash)=32),
  terms_commitment bytea NOT NULL CHECK (octet_length(terms_commitment)=32),
  contract_address text,
  state text NOT NULL CHECK (state IN ('planned','submitting','confirmed','outcome_unknown','failed')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  provider_request_id text,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state='confirmed')=(contract_address IS NOT NULL AND confirmed_at IS NOT NULL))
);

CREATE INDEX invoice_contracts_tenant_state_idx
  ON stellar.invoice_contracts(organization_id,state,updated_at DESC,id DESC);

CREATE TABLE stellar.wallet_readiness (
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  wallet_binding_id uuid NOT NULL REFERENCES platform.wallet_bindings(id),
  asset_contract text NOT NULL,
  network text NOT NULL CHECK (network IN ('local','testnet')),
  state text NOT NULL CHECK (state IN ('unknown','ready','blocked')),
  account_exists boolean NOT NULL,
  network_matches boolean NOT NULL,
  trustline_ready boolean NOT NULL,
  issuer_authorized boolean NOT NULL,
  fee_ready boolean NOT NULL,
  spendable_balance numeric(38,0) NOT NULL CHECK (spendable_balance>=0),
  observed_ledger bigint NOT NULL CHECK (observed_ledger>=0),
  observed_at timestamptz NOT NULL,
  blocker_codes text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY(organization_id,wallet_binding_id,asset_contract,network)
);

CREATE TABLE stellar.transaction_intents (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  seller_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL UNIQUE REFERENCES invoice.invoices(id),
  offer_id uuid NOT NULL UNIQUE REFERENCES finance.financing_offers(id),
  invoice_contract_id uuid NOT NULL REFERENCES stellar.invoice_contracts(id),
  action text NOT NULL CHECK (action='fund_and_advance'),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  asset_contract text NOT NULL,
  amount numeric(38,0) NOT NULL CHECK (amount>0),
  source_address text NOT NULL,
  destination_address text NOT NULL,
  envelope_hash bytea NOT NULL CHECK (octet_length(envelope_hash)=32),
  simulation_ledger bigint NOT NULL CHECK (simulation_ledger>=0),
  valid_until_ledger bigint NOT NULL CHECK (valid_until_ledger>simulation_ledger),
  state text NOT NULL CHECK (state IN ('prepared','signed','submitted','confirmed','indexed','reconciled','failed','outcome_unknown','expired')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  transaction_hash text,
  provider_request_id text,
  signed_at timestamptz,
  submitted_at timestamptz,
  confirmed_at timestamptz,
  indexed_at timestamptz,
  reconciled_at timestamptz,
  failure_code text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (state='prepared' OR signed_at IS NOT NULL),
  CHECK (state NOT IN ('submitted','confirmed','indexed','reconciled') OR submitted_at IS NOT NULL),
  CHECK (state NOT IN ('confirmed','indexed','reconciled') OR (transaction_hash IS NOT NULL AND confirmed_at IS NOT NULL)),
  CHECK (state NOT IN ('indexed','reconciled') OR indexed_at IS NOT NULL),
  CHECK (state<>'reconciled' OR reconciled_at IS NOT NULL)
);

CREATE UNIQUE INDEX transaction_intents_tx_hash_idx
  ON stellar.transaction_intents(network,transaction_hash)
  WHERE transaction_hash IS NOT NULL;
CREATE INDEX transaction_intents_worker_idx
  ON stellar.transaction_intents(state,updated_at,id)
  WHERE state IN ('signed','submitted','outcome_unknown');
