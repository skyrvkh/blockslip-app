ALTER TABLE invoice.invoices
  ADD COLUMN execution_mode text NOT NULL DEFAULT 'deterministic_legacy'
    CHECK (execution_mode IN ('deterministic_legacy','soroban'));

UPDATE invoice.invoices invoice
SET execution_mode='soroban'
FROM stellar.invoice_contracts contract
WHERE contract.invoice_id=invoice.id
  AND contract.execution_mode='soroban';

CREATE INDEX invoices_execution_mode_idx
  ON invoice.invoices(execution_mode, state, updated_at DESC, id DESC);
