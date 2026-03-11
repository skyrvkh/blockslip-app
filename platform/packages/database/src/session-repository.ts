import type { Pool } from "pg";

export type SessionMembership = Readonly<{
  userId: string;
  displayName: string;
  organizationId: string;
  organizationName: string;
  roles: string[];
  permissions: string[];
}>;

const rolePermissions: Readonly<Record<string, readonly string[]>> = Object.freeze({
  seller_member: ["invoice.create", "invoice.read", "invoice.evidence.upload", "invoice.submit", "offer.read", "offer.accept", "portfolio.read", "integration.read", "anchor.execute", "webhook.manage", "export.request", "export.read"],
  funder_member: ["opportunity.read", "offer.create", "offer.read", "offer.withdraw", "funding.read", "funding.prepare", "funding.authorize", "portfolio.read", "integration.read", "anchor.execute", "webhook.manage", "export.request", "export.read", "pool.read", "pool.deposit", "pool.withdraw", "pool.transfer"],
  verifier: ["verification.read", "verification.claim", "verification.decide"],
  buyer_representative: ["repayment.read", "repayment.prepare", "repayment.authorize"],
  compliance_officer: ["compliance.read", "compliance.screen", "compliance.decide"],
  finance_operator: ["reconciliation.read", "reconciliation.run", "reconciliation.repair.propose", "reconciliation.repair.approve", "integration.read", "anchor.execute", "webhook.manage", "export.request", "export.read", "pool.read", "pool.allocate", "pool.repay", "pool.loss", "pool.value", "pool.manage"],
});

export class SessionRepository {
  public constructor(private readonly pool: Pool) {}

  public async resolve(userId: string, organizationId: string): Promise<SessionMembership | null> {
    const result = await this.pool.query<{ display_name: string; organization_name: string; role: string }>(`SELECT
      users.display_name, organizations.display_name AS organization_name, memberships.role
      FROM platform.organization_memberships memberships
      JOIN platform.users users ON users.id = memberships.user_id
      JOIN platform.organizations organizations ON organizations.id = memberships.organization_id
      WHERE memberships.user_id = $1 AND memberships.organization_id = $2
        AND memberships.status = 'active' AND organizations.status = 'active'`, [userId, organizationId]);
    if (!result.rowCount) return null;
    const roles = result.rows.map((row) => row.role);
    return Object.freeze({
      userId,
      displayName: result.rows[0]!.display_name,
      organizationId,
      organizationName: result.rows[0]!.organization_name,
      roles,
      permissions: [...new Set(roles.flatMap((role) => rolePermissions[role] ?? []))],
    });
  }
}
