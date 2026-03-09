CREATE SCHEMA IF NOT EXISTS servicing;

ALTER TABLE platform.buyers
  ADD COLUMN debtor_organization_id uuid REFERENCES platform.organizations(id);

ALTER TABLE invoice.invoices DROP CONSTRAINT invoices_state_check;
ALTER TABLE invoice.invoices ADD CONSTRAINT invoices_state_check CHECK (state IN (
  'draft','evidence_processing','ready_to_submit','submitted','duplicate_review_required',
  'verified','rejected','offer_made','offer_accepted','funded','advanced','partially_repaid',
  'repaid','past_due','defaulted','settled','cancelled'
));
ALTER TABLE invoice.invoices DROP CONSTRAINT invoices_submission_state_check;
ALTER TABLE invoice.invoices ADD CONSTRAINT invoices_submission_state_check CHECK (
  (state IN (
    'submitted','duplicate_review_required','verified','rejected','offer_made','offer_accepted',
    'funded','advanced','partially_repaid','repaid','past_due','defaulted','settled'
  ) AND submitted_at IS NOT NULL)
  OR (state IN ('draft','evidence_processing','ready_to_submit') AND submitted_at IS NULL)
  OR state='cancelled'
);

CREATE TABLE servicing.payment_instructions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  payer_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  asset_contract text NOT NULL,
  destination_contract_address text NOT NULL,
  payment_reference text NOT NULL,
  maximum_amount numeric(38,0) NOT NULL CHECK (maximum_amount>0),
  state text NOT NULL CHECK (state IN ('issued','used','expired','replaced')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (payer_organization_id,payment_reference),
  CHECK ((state='used')=(used_at IS NOT NULL))
);
CREATE UNIQUE INDEX payment_instructions_one_issued_invoice_idx
  ON servicing.payment_instructions(invoice_id) WHERE state='issued';
CREATE INDEX payment_instructions_payer_state_idx
  ON servicing.payment_instructions(payer_organization_id,state,updated_at DESC,id DESC);

CREATE TABLE servicing.repayment_totals (
  invoice_id uuid PRIMARY KEY REFERENCES invoice.invoices(id),
  total_repaid numeric(38,0) NOT NULL DEFAULT 0 CHECK (total_repaid>=0),
  principal_paid numeric(38,0) NOT NULL DEFAULT 0 CHECK (principal_paid>=0),
  financing_charge_paid numeric(38,0) NOT NULL DEFAULT 0 CHECK (financing_charge_paid>=0),
  platform_fee_paid numeric(38,0) NOT NULL DEFAULT 0 CHECK (platform_fee_paid>=0),
  seller_residual_paid numeric(38,0) NOT NULL DEFAULT 0 CHECK (seller_residual_paid>=0),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (principal_paid+financing_charge_paid+platform_fee_paid+seller_residual_paid=total_repaid)
);

CREATE TABLE servicing.repayments (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  seller_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  funder_organization_id uuid NOT NULL REFERENCES platform.organizations(id),
  invoice_id uuid NOT NULL REFERENCES invoice.invoices(id),
  offer_id uuid NOT NULL REFERENCES finance.financing_offers(id),
  payment_instruction_id uuid NOT NULL REFERENCES servicing.payment_instructions(id),
  network text NOT NULL CHECK (network IN ('local','testnet')),
  asset_contract text NOT NULL,
  payer_address text NOT NULL,
  requested_amount numeric(38,0) NOT NULL CHECK (requested_amount>0),
  accepted_amount numeric(38,0) NOT NULL CHECK (accepted_amount>0 AND accepted_amount<=requested_amount),
  principal_amount numeric(38,0) NOT NULL CHECK (principal_amount>=0),
  financing_charge_amount numeric(38,0) NOT NULL CHECK (financing_charge_amount>=0),
  platform_fee_amount numeric(38,0) NOT NULL CHECK (platform_fee_amount>=0),
  seller_residual_amount numeric(38,0) NOT NULL CHECK (seller_residual_amount>=0),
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
  CHECK (principal_amount+financing_charge_amount+platform_fee_amount+seller_residual_amount=accepted_amount),
  CHECK (state='prepared' OR signed_at IS NOT NULL),
  CHECK (state NOT IN ('submitted','confirmed','indexed','reconciled') OR submitted_at IS NOT NULL),
  CHECK (state NOT IN ('confirmed','indexed','reconciled') OR (transaction_hash IS NOT NULL AND confirmed_at IS NOT NULL)),
  CHECK (state NOT IN ('indexed','reconciled') OR indexed_at IS NOT NULL),
  CHECK (state<>'reconciled' OR reconciled_at IS NOT NULL)
);
CREATE UNIQUE INDEX repayments_one_active_invoice_idx
  ON servicing.repayments(invoice_id)
  WHERE state IN ('prepared','signed','submitted','confirmed','indexed','outcome_unknown');
CREATE UNIQUE INDEX repayments_transaction_hash_idx
  ON servicing.repayments(network,transaction_hash) WHERE transaction_hash IS NOT NULL;
CREATE INDEX repayments_worker_idx
  ON servicing.repayments(state,updated_at,id)
  WHERE state IN ('signed','submitted','outcome_unknown');
CREATE INDEX repayments_invoice_history_idx
  ON servicing.repayments(invoice_id,reconciled_at DESC,id DESC)
  WHERE state='reconciled';

CREATE TABLE servicing.past_due_transitions (
  invoice_id uuid PRIMARY KEY REFERENCES invoice.invoices(id),
  policy_version text NOT NULL,
  eligible_at timestamptz NOT NULL,
  transitioned_at timestamptz NOT NULL,
  observed_ledger bigint NOT NULL CHECK (observed_ledger>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
