ALTER TABLE invoice.invoices
  ALTER COLUMN document_hash DROP NOT NULL,
  ALTER COLUMN metadata_hash DROP NOT NULL;

UPDATE invoice.invoices
SET document_hash = NULL, metadata_hash = NULL
WHERE state = 'draft' AND document_hash = decode(repeat('00', 32), 'hex');

ALTER TABLE invoice.invoices DROP CONSTRAINT IF EXISTS invoices_organization_id_document_hash_key;
CREATE UNIQUE INDEX invoices_document_commitment_unique_idx
  ON invoice.invoices (organization_id, document_hash)
  WHERE document_hash IS NOT NULL;
