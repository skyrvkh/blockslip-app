CREATE SCHEMA IF NOT EXISTS compliance;

CREATE TABLE compliance.business_profiles (
  organization_id uuid PRIMARY KEY REFERENCES platform.organizations(id),
  legal_name_hash bytea NOT NULL CHECK (octet_length(legal_name_hash)=32),
  registration_hash bytea NOT NULL CHECK (octet_length(registration_hash)=32),
  jurisdiction char(2) NOT NULL CHECK (jurisdiction ~ '^[A-Z]{2}$'),
  state text NOT NULL CHECK (state IN ('draft','pending_review','needs_information','approved','suspended')),
  risk_tier text CHECK (risk_tier IN ('low','medium','high')),
  policy_version text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  last_reviewed_at timestamptz,
  next_review_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX compliance_profiles_state_review_idx ON compliance.business_profiles(state,next_review_at,organization_id);

CREATE TABLE compliance.beneficial_owners (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES compliance.business_profiles(organization_id),
  subject_hash bytea NOT NULL CHECK (octet_length(subject_hash)=32),
  ownership_basis_points integer NOT NULL CHECK (ownership_basis_points BETWEEN 1 AND 10000),
  verification_state text NOT NULL CHECK (verification_state IN ('pending','verified','rejected')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organization_id,subject_hash)
);

CREATE TABLE compliance.screenings (
  id uuid PRIMARY KEY,
  operator_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  subject_organization_id uuid NOT NULL REFERENCES compliance.business_profiles(organization_id),
  provider text NOT NULL CHECK (provider='deterministic_mock'),
  provider_request_id text NOT NULL UNIQUE,
  checks text[] NOT NULL CHECK (cardinality(checks)>0),
  result text NOT NULL CHECK (result IN ('clear','review','potential_match')),
  reason_codes jsonb NOT NULL,
  policy_version text NOT NULL,
  screened_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at>screened_at),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX compliance_screenings_subject_time_idx ON compliance.screenings(subject_organization_id,screened_at DESC,id DESC);

CREATE TABLE compliance.cases (
  id uuid PRIMARY KEY,
  operator_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  subject_organization_id uuid NOT NULL REFERENCES compliance.business_profiles(organization_id),
  screening_id uuid REFERENCES compliance.screenings(id),
  state text NOT NULL CHECK (state IN ('open','in_review','resolved','escalated')),
  reason_code text NOT NULL,
  assigned_user_id uuid REFERENCES platform.users(id),
  outcome text CHECK (outcome IN ('approve','needs_information','suspend','false_positive')),
  decision_hash bytea CHECK (decision_hash IS NULL OR octet_length(decision_hash)=32),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  opened_at timestamptz NOT NULL,
  resolved_at timestamptz,
  updated_at timestamptz NOT NULL,
  CHECK ((state='resolved')=(resolved_at IS NOT NULL)),
  CHECK ((state='resolved')=(outcome IS NOT NULL))
);
CREATE UNIQUE INDEX compliance_one_active_case_idx ON compliance.cases(subject_organization_id) WHERE state IN ('open','in_review','escalated');
CREATE INDEX compliance_cases_queue_idx ON compliance.cases(state,opened_at,id);

CREATE TABLE compliance.qualifications (
  id uuid PRIMARY KEY,
  subject_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  qualification text NOT NULL CHECK (qualification IN ('seller','funder','verifier','buyer_representative')),
  state text NOT NULL CHECK (state IN ('active','expired','suspended','revoked')),
  policy_version text NOT NULL,
  approved_by_user_id uuid REFERENCES platform.users(id),
  effective_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at>effective_at),
  updated_at timestamptz NOT NULL,
  UNIQUE(subject_organization_id,qualification)
);
CREATE INDEX compliance_qualifications_expiry_idx ON compliance.qualifications(state,expires_at,subject_organization_id);
