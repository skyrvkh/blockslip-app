ALTER TABLE integration.webhook_endpoints
  DROP CONSTRAINT webhook_endpoints_organization_id_target_url_key;
CREATE UNIQUE INDEX webhook_one_active_target_idx
  ON integration.webhook_endpoints(organization_id,target_url)
  WHERE state='active';
