ALTER TABLE finance.financing_offers
  ADD COLUMN funder_user_id uuid REFERENCES platform.users(id),
  ADD COLUMN invoice_amount_snapshot numeric(38,0),
  ADD COLUMN seller_residual_amount numeric(38,0),
  ADD COLUMN terms_commitment bytea CHECK (terms_commitment IS NULL OR octet_length(terms_commitment)=32),
  ADD COLUMN disclosure_version text,
  ADD COLUMN accepted_by_user_id uuid REFERENCES platform.users(id),
  ADD COLUMN accepted_at timestamptz,
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN expired_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD CONSTRAINT financing_offer_claims_check CHECK (
    invoice_amount_snapshot IS NULL OR (
      advance_amount<=invoice_amount_snapshot
      AND funder_repayment_amount+platform_fee_amount+seller_residual_amount=invoice_amount_snapshot
    )
  ),
  ADD CONSTRAINT financing_offer_state_timestamps_check CHECK (
    (state='accepted' AND accepted_at IS NOT NULL)
    OR (state='withdrawn' AND withdrawn_at IS NOT NULL)
    OR (state='expired' AND expired_at IS NOT NULL)
    OR state IN ('active','superseded')
  );

CREATE UNIQUE INDEX one_active_offer_per_funder_invoice_idx
  ON finance.financing_offers (invoice_id,funder_organization_id)
  WHERE state='active';

CREATE INDEX financing_offers_funder_state_idx
  ON finance.financing_offers (funder_organization_id,state,updated_at DESC,id DESC);

CREATE TABLE finance.funder_mandates (
  id uuid PRIMARY KEY,
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  asset_contract text NOT NULL REFERENCES platform.asset_policies(asset_contract),
  maximum_single_advance numeric(38,0) NOT NULL CHECK (maximum_single_advance>0),
  maximum_total_exposure numeric(38,0) NOT NULL CHECK (maximum_total_exposure>=maximum_single_advance),
  maximum_tenor_days integer NOT NULL CHECK (maximum_tenor_days BETWEEN 1 AND 365),
  status text NOT NULL CHECK (status IN ('active','suspended','revoked')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (funder_organization_id,asset_contract)
);

CREATE TABLE finance.exposure_reservations (
  id uuid PRIMARY KEY,
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  offer_id uuid NOT NULL UNIQUE REFERENCES finance.financing_offers(id),
  asset_contract text NOT NULL,
  amount numeric(38,0) NOT NULL CHECK (amount>0),
  state text NOT NULL CHECK (state IN ('reserved','funded','released')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX exposure_reservations_active_idx
  ON finance.exposure_reservations (funder_organization_id,asset_contract,state,created_at,id)
  WHERE state IN ('reserved','funded');
