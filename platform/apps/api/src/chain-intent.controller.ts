import { Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, Param, Post, Req, Res, ServiceUnavailableException, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import { ChainIntentError, type ChainIntentAction } from "@blockslips/database";
import { SorobanRpcError } from "@blockslips/stellar";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { PrepareChainIntentDto, SubmitSignedChainIntentDto } from "./chain-intent.dto.js";
import { ChainIntentService, ChainWorkflowError } from "./chain-intent.service.js";

@Controller("v1/organizations/:organizationId/chain")
@UseGuards(SandboxAuthGuard)
export class ChainIntentController {
  public constructor(private readonly chain: ChainIntentService) {}
  @Get("wallet-readiness") public async readiness(@Param("organizationId") organizationId:string,@Req() request:AuthenticatedRequest){this.require(request,"invoice.read");return this.chain.readiness(organizationId);}
  @Get("intents/:intentId") public async get(@Param("organizationId") organizationId:string,@Param("intentId") intentId:string,@Req() request:AuthenticatedRequest){this.require(request,"invoice.read");try{return await this.chain.get(organizationId,intentId);}catch(error){this.error(error);}}
  @Post("intents") public async prepare(@Param("organizationId") organizationId:string,@Req() request:AuthenticatedRequest,@Body() command:PrepareChainIntentDto,@Headers("idempotency-key") key:string|undefined,@Headers("x-csrf-token") csrf:string|undefined,@Res({passthrough:true}) response:{header(name:string,value:string):void}){
    this.require(request,permission(command.action));this.headers(key,csrf);try{const result=await this.chain.prepare({organizationId,actorUserId:request.session!.userId,...command,idempotencyKey:key!});response.header("idempotency-replayed",result.replayed?"true":"false");return result;}catch(error){this.error(error);}
  }
  @Post("intents/:intentId/submissions") @HttpCode(202) public async submit(@Param("organizationId") organizationId:string,@Param("intentId") intentId:string,@Req() request:AuthenticatedRequest,@Body() command:SubmitSignedChainIntentDto,@Headers("x-csrf-token") csrf:string|undefined){this.require(request,"invoice.read");if(csrf!=="sandbox-csrf")throw new ForbiddenException({code:"CSRF_INVALID"});try{return await this.chain.submit({organizationId,intentId,signedXdr:command.signedXdr});}catch(error){this.error(error);}}
  private require(request:AuthenticatedRequest,required:string){if(!request.session!.permissions.includes(required))throw new ForbiddenException({code:"ACTION_NOT_PERMITTED"});}
  private headers(key:string|undefined,csrf:string|undefined){if(!key)throw new HttpException({code:"IDEMPOTENCY_KEY_REQUIRED"},428);if(csrf!=="sandbox-csrf")throw new ForbiddenException({code:"CSRF_INVALID"});}
  private error(error:unknown):never{if(error instanceof ChainIntentError){if(error.code==="NOT_FOUND")throw new ConflictException({code:error.code});throw new ConflictException({code:error.code});}if(error instanceof ChainWorkflowError){if(error.code==="CHAIN_NOT_CONFIGURED")throw new ServiceUnavailableException({code:error.code});if(["INVOICE_NOT_FOUND","OFFER_NOT_FOUND"].includes(error.code))throw new UnprocessableEntityException({code:error.code});throw new ConflictException({code:error.code});}if(error instanceof SorobanRpcError){if(error.code==="SIMULATION_FAILED"||error.code==="RESTORE_REQUIRED")throw new UnprocessableEntityException({code:error.code});throw new ConflictException({code:error.code});}throw error;}
}
function permission(action:ChainIntentAction):string{return({create_and_submit:"invoice.submit",verify:"verification.decide",reject:"verification.decide",make_offer:"offer.create",accept_offer:"offer.accept",fund_and_advance:"funding.prepare",repay:"repayment.prepare"})[action];}
