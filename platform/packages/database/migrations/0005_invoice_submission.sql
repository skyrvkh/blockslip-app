CREATE SCHEMA IF NOT EXISTS verification;

ALTER TABLE invoice.invoices DROP CONSTRAINT IF EXISTS invoices_state_check;
ALTER TABLE invoice.invoices
  ADD CONSTRAINT invoices_state_check CHECK (state IN (
    'draft','evidence_processing','ready_to_submit','submitted','duplicate_review_required',
    'verified','rejected','offer_made','offer_accepted','funded','advanced','repaid',
    'past_due','defaulted','settled','cancelled'
  )),
  ADD COLUMN selected_evidence_set_id uuid REFERENCES evidence.evidence_sets(id),
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN submitted_by_user_id uuid REFERENCES platform.users(id),
  ADD COLUMN legal_acceptance_id uuid,
  ADD CONSTRAINT invoices_submission_state_check CHECK (
    (state IN ('submitted','duplicate_review_required') AND submitted_at IS NOT NULL)
    OR (state NOT IN ('submitted','duplicate_review_required') AND submitted_at IS NULL)
  );

ALTER TABLE platform.audit_events
  ALTER COLUMN actor_user_id DROP NOT NULL,
  ADD COLUMN actor_type text NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user','system')),
  ADD CONSTRAINT audit_actor_shape_check CHECK (
    (actor_type='user' AND actor_user_id IS NOT NULL)
    OR (actor_type='system' AND actor_user_id IS NULL)
  );

CREATE TABLE platform.wallet_bindings (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  public_address text NOT NULL CHECK (char_length(public_address) BETWEEN 16 AND 128),
  status text NOT NULL CHECK (status IN ('active','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id, network)
);

CREATE TABLE invoice.legal_acceptances (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  actor_user_id uuid NOT NULL REFERENCES platform.users(id),
  legal_text_version text NOT NULL,
  legal_text_commitment bytea NOT NULL CHECK (octet_length(legal_text_commitment)=32),
  accepted_at timestamptz NOT NULL,
  correlation_id text NOT NULL,
  UNIQUE (invoice_id, legal_text_version, actor_user_id)
);

ALTER TABLE invoice.invoices
  ADD CONSTRAINT invoices_legal_acceptance_fk FOREIGN KEY (legal_acceptance_id) REFERENCES invoice.legal_acceptances(id);

CREATE TABLE verification.reviews (
  id uuid PRIMARY KEY,
  seller_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  evidence_set_id uuid NOT NULL REFERENCES evidence.evidence_sets(id),
  state text NOT NULL CHECK (state IN ('pending','in_review','information_requested','approved','rejected','cancelled')),
  assigned_verifier_user_id uuid REFERENCES platform.users(id),
  submitted_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (invoice_id)
);

CREATE INDEX verification_reviews_queue_idx ON verification.reviews (state, submitted_at, id)
  WHERE state IN ('pending','in_review','information_requested');

CREATE TABLE verification.duplicate_review_cases (
  id uuid PRIMARY KEY,
  seller_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  evidence_set_id uuid NOT NULL REFERENCES evidence.evidence_sets(id),
  match_type text NOT NULL CHECK (match_type IN ('raw_document_hash','invoice_fingerprint','both')),
  state text NOT NULL CHECK (state IN ('pending','cleared','confirmed_duplicate','closed')),
  created_at timestamptz NOT NULL,
  resolved_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (invoice_id, evidence_set_id)
);

CREATE INDEX duplicate_review_pending_idx ON verification.duplicate_review_cases (created_at, id) WHERE state='pending';

CREATE TABLE platform.operations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  operation_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('accepted','processing','succeeded','failed')),
  correlation_id text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX platform_operations_tenant_created_idx ON platform.operations (organization_id, created_at DESC, id DESC);
CREATE INDEX invoices_submission_queue_idx ON invoice.invoices (organization_id, state, updated_at DESC, id DESC)
  WHERE state IN ('ready_to_submit','submitted','duplicate_review_required');
