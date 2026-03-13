CREATE TABLE accounting.reconciliation_runs (
  id uuid PRIMARY KEY,
  operator_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  state text NOT NULL CHECK (state IN ('running','completed','completed_with_exceptions','failed')),
  policy_version text NOT NULL,
  cutoff_ledger bigint NOT NULL CHECK (cutoff_ledger>=0),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL CHECK(window_end>=window_start),
  ledger_event_count integer NOT NULL DEFAULT 0 CHECK(ledger_event_count>=0),
  journal_entry_count integer NOT NULL DEFAULT 0 CHECK(journal_entry_count>=0),
  total_debit numeric(38,0) NOT NULL DEFAULT 0 CHECK(total_debit>=0),
  total_credit numeric(38,0) NOT NULL DEFAULT 0 CHECK(total_credit>=0),
  variance numeric(38,0) NOT NULL DEFAULT 0,
  exception_count integer NOT NULL DEFAULT 0 CHECK(exception_count>=0),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK ((state='running')=(completed_at IS NULL))
);
CREATE INDEX reconciliation_runs_time_idx ON accounting.reconciliation_runs(started_at DESC,id DESC);

CREATE TABLE accounting.reconciliation_exceptions (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES accounting.reconciliation_runs(id),
  exception_code text NOT NULL CHECK(exception_code IN ('missing_journals','orphan_journals','unbalanced_organization','global_variance')),
  transaction_hash text,
  organization_id uuid REFERENCES platform.organizations(id),
  expected_amount numeric(38,0),
  actual_amount numeric(38,0),
  state text NOT NULL CHECK(state IN ('open','acknowledged','resolved')),
  resolution_hash bytea CHECK(resolution_hash IS NULL OR octet_length(resolution_hash)=32),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(run_id,exception_code,transaction_hash,organization_id)
);
CREATE INDEX reconciliation_exceptions_queue_idx ON accounting.reconciliation_exceptions(state,created_at,id);

CREATE TABLE accounting.repair_requests (
  id uuid PRIMARY KEY,
  exception_id uuid NOT NULL REFERENCES accounting.reconciliation_exceptions(id),
  operator_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  proposed_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  approved_by_user_id uuid REFERENCES platform.users(id),
  action text NOT NULL CHECK(action IN ('reindex_transaction','regenerate_journal','mark_expected_exception')),
  rationale_hash bytea NOT NULL CHECK(octet_length(rationale_hash)=32),
  state text NOT NULL CHECK(state IN ('proposed','approved','rejected','applied')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  proposed_at timestamptz NOT NULL,
  decided_at timestamptz,
  applied_at timestamptz,
  updated_at timestamptz NOT NULL,
  CHECK (approved_by_user_id IS NULL OR approved_by_user_id<>proposed_by_user_id),
  CHECK ((state IN ('approved','rejected','applied'))=(decided_at IS NOT NULL)),
  CHECK ((state='applied')=(applied_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_active_repair_per_exception_idx ON accounting.repair_requests(exception_id) WHERE state IN ('proposed','approved');

CREATE TABLE accounting.portfolio_snapshots (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  perspective text NOT NULL CHECK(perspective IN ('seller','funder')),
  asset_contract text NOT NULL,
  as_of timestamptz NOT NULL,
  metrics jsonb NOT NULL,
  source_commitment bytea NOT NULL CHECK(octet_length(source_commitment)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organization_id,perspective,asset_contract,as_of)
);
CREATE INDEX portfolio_snapshots_lookup_idx ON accounting.portfolio_snapshots(organization_id,perspective,as_of DESC,id DESC);
