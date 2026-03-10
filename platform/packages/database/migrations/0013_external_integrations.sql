CREATE SCHEMA IF NOT EXISTS integration;

CREATE TABLE integration.anchor_transactions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  requested_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  direction text NOT NULL CHECK(direction IN ('deposit','withdrawal')),
  asset_code text NOT NULL CHECK(asset_code='USDC'),
  amount numeric(38,0) NOT NULL CHECK(amount>0),
  state text NOT NULL CHECK(state IN ('pending','completed','refunded','failed','expired')),
  scenario text NOT NULL CHECK(scenario IN ('complete','refund','fail')),
  provider text NOT NULL CHECK(provider='deterministic_mock_anchor'),
  provider_transaction_id text UNIQUE,
  failure_code text,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK ((state IN ('completed','refunded','failed','expired'))=(completed_at IS NOT NULL))
);
CREATE INDEX anchor_transactions_org_time_idx ON integration.anchor_transactions(organization_id,created_at DESC,id DESC);
CREATE INDEX anchor_transactions_work_idx ON integration.anchor_transactions(created_at,id) WHERE state='pending';

CREATE TABLE integration.webhook_endpoints (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  created_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 80),
  target_url text NOT NULL CHECK(char_length(target_url) BETWEEN 10 AND 500),
  event_types text[] NOT NULL CHECK(cardinality(event_types)>0),
  signing_key_id text NOT NULL,
  state text NOT NULL CHECK(state IN ('active','disabled')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(organization_id,target_url)
);
CREATE INDEX webhook_endpoints_org_state_idx ON integration.webhook_endpoints(organization_id,state,created_at DESC,id DESC);

CREATE TABLE integration.webhook_deliveries (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  endpoint_id uuid NOT NULL REFERENCES integration.webhook_endpoints(id),
  outbox_event_id uuid NOT NULL REFERENCES platform.outbox(id),
  event_type text NOT NULL,
  state text NOT NULL CHECK(state IN ('queued','retrying','delivered','dead_lettered')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL,
  locked_until timestamptz,
  response_status integer,
  response_hash bytea CHECK(response_hash IS NULL OR octet_length(response_hash)=32),
  last_error_code text,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  delivered_at timestamptz,
  UNIQUE(endpoint_id,outbox_event_id),
  CHECK ((state='delivered')=(delivered_at IS NOT NULL))
);
CREATE INDEX webhook_deliveries_work_idx ON integration.webhook_deliveries(next_attempt_at,id) WHERE state IN ('queued','retrying');
CREATE INDEX webhook_deliveries_org_time_idx ON integration.webhook_deliveries(organization_id,created_at DESC,id DESC);

CREATE TABLE accounting.financial_exports (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  requested_by_user_id uuid NOT NULL REFERENCES platform.users(id),
  kind text NOT NULL CHECK(kind IN ('journal','portfolio','audit_evidence')),
  format text NOT NULL CHECK(format IN ('jsonl','csv')),
  state text NOT NULL CHECK(state IN ('requested','generating','available','failed','expired')),
  as_of timestamptz NOT NULL,
  object_key text,
  sha256 bytea CHECK(sha256 IS NULL OR octet_length(sha256)=32),
  failure_code text,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  available_at timestamptz,
  expires_at timestamptz,
  CHECK ((state='available')=(object_key IS NOT NULL AND sha256 IS NOT NULL AND available_at IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX financial_exports_org_time_idx ON accounting.financial_exports(organization_id,created_at DESC,id DESC);
CREATE INDEX financial_exports_work_idx ON accounting.financial_exports(created_at,id) WHERE state='requested';
