import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Req, Res, UseGuards } from "@nestjs/common";
import { PortfolioRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";

@Controller("v1/organizations/:organizationId/reporting")
@UseGuards(SandboxAuthGuard)
export class PortfolioController{
  private readonly portfolios:PortfolioRepository;
  public constructor(@Inject(DatabaseProvider)database:DatabaseProvider){this.portfolios=new PortfolioRepository(database.pool);}
  @Get("portfolio/:perspective") public async portfolio(@Param("organizationId")organizationId:string,@Param("perspective")perspective:string,@Req()request:AuthenticatedRequest,@Res({passthrough:true})response:{header(name:string,value:string):void}){if(!request.session!.permissions.includes("portfolio.read"))throw new ForbiddenException({code:"ACTION_NOT_PERMITTED"});if(!["seller","funder"].includes(perspective))throw new NotFoundException({code:"PORTFOLIO_NOT_FOUND"});const required=perspective==="seller"?"seller_member":"funder_member";if(!request.session!.roles.includes(required))throw new NotFoundException({code:"PORTFOLIO_NOT_FOUND"});response.header("cache-control","private, no-store");return perspective==="seller"?this.portfolios.seller(organizationId):this.portfolios.funder(organizationId);}
}
