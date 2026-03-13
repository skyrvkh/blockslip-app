import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException, NotFoundException } from "@nestjs/common";
import { SessionRepository, type SessionMembership } from "@blockslips/database";
import { DatabaseProvider } from "./database.provider.js";

export type AuthenticatedRequest = { headers: Record<string, string | string[] | undefined>; params: { organizationId?: string }; session?: SessionMembership };

@Injectable()
export class SandboxAuthGuard implements CanActivate {
  private readonly sessions: SessionRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) { this.sessions = new SessionRepository(database.pool); }

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const token = Array.isArray(authorization) ? authorization[0] : authorization;
    if (!token?.startsWith("Bearer sandbox:")) throw new UnauthorizedException({ code: "AUTHENTICATION_REQUIRED" });
    const userId = token.slice("Bearer sandbox:".length);
    const headerOrganization = request.headers["x-organization-id"];
    const organizationId = request.params.organizationId ?? (Array.isArray(headerOrganization) ? headerOrganization[0] : headerOrganization);
    if (!organizationId) throw new UnauthorizedException({ code: "ORGANIZATION_CONTEXT_REQUIRED" });
    const session = await this.sessions.resolve(userId, organizationId);
    if (!session) throw new NotFoundException({ code: "ORGANIZATION_NOT_FOUND" });
    request.session = session;
    return true;
  }
}
