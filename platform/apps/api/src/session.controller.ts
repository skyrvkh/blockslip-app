import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import type { RuntimeConfig } from "./runtime-config.js";
import { Inject } from "@nestjs/common";

@Controller("v1/session")
@UseGuards(SandboxAuthGuard)
export class SessionController {
  public constructor(@Inject("RuntimeConfig") private readonly config: RuntimeConfig) {}
  @Get("context")
  public context(@Req() request: AuthenticatedRequest): object {
    const session = request.session!;
    return { user: { id: session.userId, displayName: session.displayName }, selectedOrganization: { id: session.organizationId, displayName: session.organizationName }, roles: session.roles, permissions: session.permissions, permittedLandingRoutes: session.roles.includes("seller_member") ? [`/app/organizations/${session.organizationId}/seller/invoices`] : [], delivery: { profile: this.config.deliveryProfile, network: this.config.network }, reauthenticatedAt: null };
  }
}
