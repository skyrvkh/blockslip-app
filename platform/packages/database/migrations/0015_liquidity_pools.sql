CREATE SCHEMA IF NOT EXISTS liquidity;

CREATE TABLE liquidity.funding_pools (
  id uuid PRIMARY KEY,
  manager_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 120),
  asset_code text NOT NULL CHECK(asset_code='USDC'),
  asset_contract text NOT NULL,
  state text NOT NULL CHECK(state IN ('draft','approved','active','suspended','wind_down','closed')),
  policy_version text NOT NULL,
  contract_version text NOT NULL,
  share_scale bigint NOT NULL CHECK(share_scale=10000000),
  reserve_bps integer NOT NULL CHECK(reserve_bps BETWEEN 0 AND 10000),
  minimum_liquidity_bps integer NOT NULL CHECK(minimum_liquidity_bps BETWEEN 0 AND 10000),
  maximum_concentration_bps integer NOT NULL CHECK(maximum_concentration_bps BETWEEN 1 AND 10000),
  cash_balance numeric(38,0) NOT NULL DEFAULT 0 CHECK(cash_balance>=0),
  reserved_liquidity numeric(38,0) NOT NULL DEFAULT 0 CHECK(reserved_liquidity>=0),
  receivable_balance numeric(38,0) NOT NULL DEFAULT 0 CHECK(receivable_balance>=0),
  reserve_balance numeric(38,0) NOT NULL DEFAULT 0 CHECK(reserve_balance>=0),
  impairment_balance numeric(38,0) NOT NULL DEFAULT 0 CHECK(impairment_balance>=0),
  total_shares numeric(38,0) NOT NULL DEFAULT 0 CHECK(total_shares>=0),
  dust_balance numeric(38,0) NOT NULL DEFAULT 0 CHECK(dust_balance>=0),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK(reserved_liquidity+reserve_balance<=cash_balance),
  UNIQUE(manager_organization_id,display_name)
);
CREATE INDEX funding_pools_manager_state_idx ON liquidity.funding_pools(manager_organization_id,state,created_at DESC,id DESC);

CREATE TABLE liquidity.pool_holdings (
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  settled_shares numeric(38,0) NOT NULL DEFAULT 0 CHECK(settled_shares>=0),
  encumbered_shares numeric(38,0) NOT NULL DEFAULT 0 CHECK(encumbered_shares>=0),
  cost_basis numeric(38,0) NOT NULL DEFAULT 0 CHECK(cost_basis>=0),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY(pool_id,funder_organization_id),
  CHECK(encumbered_shares<=settled_shares)
);
CREATE INDEX pool_holdings_funder_idx ON liquidity.pool_holdings(funder_organization_id,pool_id);

CREATE TABLE liquidity.pool_deposits (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  requested_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  amount numeric(38,0) NOT NULL CHECK(amount>0),
  valuation_nav numeric(38,0) NOT NULL CHECK(valuation_nav>=0),
  valuation_total_shares numeric(38,0) NOT NULL CHECK(valuation_total_shares>=0),
  share_price numeric(38,0) NOT NULL CHECK(share_price>0),
  shares_minted numeric(38,0) NOT NULL CHECK(shares_minted>0),
  dust_amount numeric(38,0) NOT NULL CHECK(dust_amount>=0),
  state text NOT NULL CHECK(state IN ('posted','refunded')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX pool_deposits_funder_time_idx ON liquidity.pool_deposits(funder_organization_id,created_at DESC,id DESC);

CREATE TABLE liquidity.pool_allocations (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  advance_amount numeric(38,0) NOT NULL CHECK(advance_amount>0),
  expected_repayment numeric(38,0) NOT NULL CHECK(expected_repayment>=advance_amount),
  outstanding_principal numeric(38,0) NOT NULL CHECK(outstanding_principal>=0),
  outstanding_receivable numeric(38,0) NOT NULL CHECK(outstanding_receivable>=0),
  state text NOT NULL CHECK(state IN ('funded','repaid','impaired','released','failed')),
  policy_version text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  funded_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(pool_id,invoice_id),
  CHECK(outstanding_principal<=outstanding_receivable)
);
CREATE INDEX pool_allocations_state_idx ON liquidity.pool_allocations(pool_id,state,funded_at,id);

CREATE TABLE liquidity.participations (
  id uuid PRIMARY KEY,
  allocation_id uuid NOT NULL REFERENCES liquidity.pool_allocations(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  funded_amount numeric(38,0) NOT NULL CHECK(funded_amount>=0),
  repayment_claim numeric(38,0) NOT NULL CHECK(repayment_claim>=funded_amount),
  repaid_amount numeric(38,0) NOT NULL DEFAULT 0 CHECK(repaid_amount>=0),
  impaired_amount numeric(38,0) NOT NULL DEFAULT 0 CHECK(impaired_amount>=0),
  state text NOT NULL CHECK(state IN ('funded','repaid','impaired')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(allocation_id,funder_organization_id),
  CHECK(repaid_amount+impaired_amount<=repayment_claim)
);

CREATE TABLE liquidity.pool_repayments (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  allocation_id uuid NOT NULL REFERENCES liquidity.pool_allocations(id),
  amount numeric(38,0) NOT NULL CHECK(amount>0),
  principal_amount numeric(38,0) NOT NULL CHECK(principal_amount>=0),
  income_amount numeric(38,0) NOT NULL CHECK(income_amount>=0),
  reserve_contribution numeric(38,0) NOT NULL CHECK(reserve_contribution>=0),
  distributable_income numeric(38,0) NOT NULL CHECK(distributable_income>=0),
  state text NOT NULL CHECK(state='posted'),
  source_commitment bytea NOT NULL CHECK(octet_length(source_commitment)=32),
  posted_at timestamptz NOT NULL,
  UNIQUE(allocation_id,source_commitment),
  CHECK(principal_amount+income_amount=amount),
  CHECK(reserve_contribution+distributable_income=income_amount)
);

CREATE TABLE liquidity.withdrawal_requests (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  requested_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  shares_requested numeric(38,0) NOT NULL CHECK(shares_requested>0),
  shares_filled numeric(38,0) NOT NULL DEFAULT 0 CHECK(shares_filled>=0),
  amount_paid numeric(38,0) NOT NULL DEFAULT 0 CHECK(amount_paid>=0),
  state text NOT NULL CHECK(state IN ('queued','partially_filled','filled','cancelled','blocked')),
  eligible_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK(shares_filled<=shares_requested),
  CHECK((state='filled')=(shares_filled=shares_requested))
);
CREATE INDEX withdrawal_fifo_idx ON liquidity.withdrawal_requests(pool_id,eligible_at,id) WHERE state IN ('queued','partially_filled');

CREATE TABLE liquidity.pool_valuations (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  sequence integer NOT NULL CHECK(sequence>0),
  state text NOT NULL CHECK(state IN ('published','corrected')),
  cash_balance numeric(38,0) NOT NULL CHECK(cash_balance>=0),
  receivable_balance numeric(38,0) NOT NULL CHECK(receivable_balance>=0),
  reserve_balance numeric(38,0) NOT NULL CHECK(reserve_balance>=0),
  impairment_balance numeric(38,0) NOT NULL CHECK(impairment_balance>=0),
  nav numeric(38,0) NOT NULL CHECK(nav>=0),
  total_shares numeric(38,0) NOT NULL CHECK(total_shares>=0),
  share_price numeric(38,0) NOT NULL CHECK(share_price>0),
  policy_version text NOT NULL,
  source_commitment bytea NOT NULL CHECK(octet_length(source_commitment)=32),
  supersedes_id uuid REFERENCES liquidity.pool_valuations(id),
  published_at timestamptz NOT NULL,
  UNIQUE(pool_id,sequence)
);
CREATE INDEX pool_valuations_time_idx ON liquidity.pool_valuations(pool_id,published_at DESC,id DESC);

CREATE TABLE liquidity.pool_losses (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  allocation_id uuid NOT NULL REFERENCES liquidity.pool_allocations(id),
  approved_loss numeric(38,0) NOT NULL CHECK(approved_loss>0),
  reserve_applied numeric(38,0) NOT NULL CHECK(reserve_applied>=0),
  participant_nav_loss numeric(38,0) NOT NULL CHECK(participant_nav_loss>=0),
  source_commitment bytea NOT NULL CHECK(octet_length(source_commitment)=32),
  applied_at timestamptz NOT NULL,
  CHECK(reserve_applied+participant_nav_loss=approved_loss),
  UNIQUE(allocation_id,source_commitment)
);

CREATE TABLE liquidity.participation_transfers (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  from_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  to_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  shares numeric(38,0) NOT NULL CHECK(shares>0),
  state text NOT NULL CHECK(state IN ('settled','rejected')),
  policy_version text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  settled_at timestamptz,
  CHECK(from_organization_id<>to_organization_id),
  CHECK((state='settled')=(settled_at IS NOT NULL))
);

CREATE TABLE liquidity.pool_statements (
  id uuid PRIMARY KEY,
  pool_id uuid NOT NULL REFERENCES liquidity.funding_pools(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK(period_end>=period_start),
  opening_shares numeric(38,0) NOT NULL CHECK(opening_shares>=0),
  deposits numeric(38,0) NOT NULL CHECK(deposits>=0),
  withdrawals numeric(38,0) NOT NULL CHECK(withdrawals>=0),
  transfers_net numeric(38,0) NOT NULL,
  closing_shares numeric(38,0) NOT NULL CHECK(closing_shares>=0),
  closing_value numeric(38,0) NOT NULL CHECK(closing_value>=0),
  policy_version text NOT NULL,
  disclosure_version text NOT NULL,
  generated_at timestamptz NOT NULL,
  UNIQUE(pool_id,funder_organization_id,period_start,period_end),
  CHECK(opening_shares+deposits-withdrawals+transfers_net=closing_shares)
);
