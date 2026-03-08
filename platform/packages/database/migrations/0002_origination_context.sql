CREATE TABLE platform.buyers (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  display_label text NOT NULL CHECK (char_length(display_label) BETWEEN 1 AND 160),
  eligible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id, id)
);

CREATE TABLE platform.asset_policies (
  asset_contract text PRIMARY KEY,
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 12),
  decimals integer NOT NULL CHECK (decimals BETWEEN 0 AND 18),
  enabled boolean NOT NULL DEFAULT true,
  minimum_base_units numeric(38,0) NOT NULL CHECK (minimum_base_units > 0),
  maximum_base_units numeric(38,0) NOT NULL CHECK (maximum_base_units >= minimum_base_units),
  policy_version text NOT NULL,
  network text NOT NULL CHECK (network IN ('local','testnet'))
);

INSERT INTO platform.buyers(id, organization_id, display_label, eligible)
SELECT '30000000-0000-4000-8000-000000000001', id, 'Aurora Retail (Fictional)', true
FROM platform.organizations WHERE id = '10000000-0000-4000-8000-000000000001'
ON CONFLICT (id) DO NOTHING;

INSERT INTO platform.asset_policies(asset_contract, code, decimals, minimum_base_units, maximum_base_units, policy_version, network)
VALUES ('CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'USDC', 7, 10000000, 1000000000000, 'sandbox-asset-policy-v1', 'testnet')
ON CONFLICT (asset_contract) DO NOTHING;

ALTER TABLE invoice.invoices
  ADD COLUMN buyer_id uuid,
  ADD COLUMN normalized_reference text,
  ADD COLUMN issue_date date,
  ADD COLUMN asset_decimals integer,
  ADD COLUMN purchase_order_reference text,
  ADD COLUMN description text;

UPDATE invoice.invoices SET
  buyer_id = '30000000-0000-4000-8000-000000000001',
  normalized_reference = upper(trim(invoice_number)),
  issue_date = created_at::date,
  asset_decimals = 7
WHERE buyer_id IS NULL AND EXISTS (SELECT 1 FROM platform.buyers WHERE id='30000000-0000-4000-8000-000000000001');

ALTER TABLE invoice.invoices
  ALTER COLUMN buyer_id SET NOT NULL,
  ALTER COLUMN normalized_reference SET NOT NULL,
  ALTER COLUMN issue_date SET NOT NULL,
  ALTER COLUMN asset_decimals SET NOT NULL,
  ADD CONSTRAINT invoices_buyer_fk FOREIGN KEY (organization_id, buyer_id) REFERENCES platform.buyers(organization_id, id),
  ADD CONSTRAINT invoices_reference_length CHECK (char_length(normalized_reference) BETWEEN 1 AND 80),
  ADD CONSTRAINT invoices_asset_decimals CHECK (asset_decimals BETWEEN 0 AND 18),
  ADD CONSTRAINT invoices_po_length CHECK (purchase_order_reference IS NULL OR char_length(purchase_order_reference) <= 80),
  ADD CONSTRAINT invoices_description_length CHECK (description IS NULL OR char_length(description) <= 1000);

ALTER TABLE invoice.invoices DROP CONSTRAINT IF EXISTS invoices_organization_id_invoice_number_key;
CREATE UNIQUE INDEX invoices_active_reference_idx ON invoice.invoices (organization_id, buyer_id, normalized_reference) WHERE state <> 'cancelled';

CREATE TABLE platform.audit_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  actor_user_id uuid NOT NULL REFERENCES platform.users(id),
  event_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  correlation_id text NOT NULL,
  detail jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX audit_tenant_time_idx ON platform.audit_events (organization_id, occurred_at DESC, id DESC);

CREATE TABLE invoice.invoice_fingerprints (
  invoice_id uuid PRIMARY KEY REFERENCES invoice.invoices(id),
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  buyer_id uuid NOT NULL,
  normalized_reference text NOT NULL,
  policy_version text NOT NULL,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX invoice_fingerprint_unique_idx ON invoice.invoice_fingerprints (organization_id, fingerprint);
