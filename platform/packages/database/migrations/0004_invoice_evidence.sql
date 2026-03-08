CREATE SCHEMA IF NOT EXISTS evidence;

CREATE TABLE evidence.evidence_sets (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('draft','processing','ready','rejected','superseded','frozen')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (invoice_id, version)
);

CREATE UNIQUE INDEX evidence_one_active_set_per_invoice_idx
  ON evidence.evidence_sets (invoice_id)
  WHERE status NOT IN ('superseded', 'frozen');

CREATE TABLE evidence.documents (
  id uuid PRIMARY KEY,
  evidence_set_id uuid NOT NULL REFERENCES evidence.evidence_sets(id),
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  category text NOT NULL CHECK (category IN ('invoice_pdf','purchase_order','delivery_evidence','contract','other')),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 180),
  declared_mime_type text NOT NULL,
  declared_size_bytes bigint NOT NULL CHECK (declared_size_bytes BETWEEN 1 AND 20971520),
  declared_sha256 bytea NOT NULL CHECK (octet_length(declared_sha256)=32),
  object_bucket text NOT NULL,
  object_key text NOT NULL UNIQUE,
  idempotency_key text NOT NULL,
  request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
  status text NOT NULL CHECK (status IN ('upload_pending','uploaded','scanning','ready','rejected','superseded')),
  failure_code text,
  actual_size_bytes bigint,
  canonical_hash bytea CHECK (canonical_hash IS NULL OR octet_length(canonical_hash)=32),
  commitment bytea CHECK (commitment IS NULL OR octet_length(commitment)=32),
  commitment_salt bytea CHECK (commitment_salt IS NULL OR octet_length(commitment_salt)=32),
  upload_expires_at timestamptz NOT NULL,
  uploaded_at timestamptz,
  processed_at timestamptz,
  scan_attempts integer NOT NULL DEFAULT 0 CHECK (scan_attempts BETWEEN 0 AND 5),
  leased_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX evidence_documents_idempotency_idx ON evidence.documents (organization_id,idempotency_key);

CREATE INDEX evidence_documents_queue_idx ON evidence.documents (created_at,id) WHERE status IN ('uploaded','scanning');
CREATE INDEX evidence_documents_tenant_invoice_idx ON evidence.documents (organization_id,invoice_id,created_at,id);
