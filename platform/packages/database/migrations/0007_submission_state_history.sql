ALTER TABLE invoice.invoices DROP CONSTRAINT invoices_submission_state_check;
ALTER TABLE invoice.invoices ADD CONSTRAINT invoices_submission_state_check CHECK (
  (state IN (
    'submitted','duplicate_review_required','verified','rejected','offer_made','offer_accepted',
    'funded','advanced','repaid','past_due','defaulted','settled'
  ) AND submitted_at IS NOT NULL)
  OR (state IN ('draft','evidence_processing','ready_to_submit') AND submitted_at IS NULL)
  OR state='cancelled'
);
