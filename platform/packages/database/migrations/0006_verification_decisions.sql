ALTER TABLE verification.reviews
  ADD COLUMN assigned_verifier_organization_id uuid REFERENCES platform.organizations(id),
  ADD COLUMN decision_reason_code text,
  ADD COLUMN decided_at timestamptz,
  ADD CONSTRAINT verification_assignment_shape_check CHECK (
    (assigned_verifier_user_id IS NULL AND assigned_verifier_organization_id IS NULL)
    OR (assigned_verifier_user_id IS NOT NULL AND assigned_verifier_organization_id IS NOT NULL)
  ),
  ADD CONSTRAINT verification_decision_shape_check CHECK (
    (state IN ('approved','rejected') AND decision_reason_code IS NOT NULL AND decided_at IS NOT NULL)
    OR (state NOT IN ('approved','rejected') AND decision_reason_code IS NULL AND decided_at IS NULL)
  );

CREATE INDEX verification_reviews_assignee_queue_idx
  ON verification.reviews (assigned_verifier_organization_id, assigned_verifier_user_id, state, submitted_at, id)
  WHERE state IN ('pending','in_review','information_requested');
