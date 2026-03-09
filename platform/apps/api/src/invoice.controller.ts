import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { BadRequestException, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Query, Req, Res, UseGuards, Body } from "@nestjs/common";
import { OriginationPolicyError, OriginationRepository, PersistenceConflictError, SellerInvoiceRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { CreateInvoiceDto } from "./invoice.dto.js";
import type { RuntimeConfig } from "./runtime-config.js";

@Controller("v1/organizations/:organizationId/invoices")
@UseGuards(SandboxAuthGuard)
export class InvoiceController {
  private readonly origination: OriginationRepository;
  private readonly sellerInvoices: SellerInvoiceRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider, @Inject("RuntimeConfig") private readonly config: RuntimeConfig) { this.origination = new OriginationRepository(database.pool); this.sellerInvoices = new SellerInvoiceRepository(database.pool); }

  @Get()
  public async list(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Query() query: Record<string,string|string[]|undefined>, @Res({ passthrough:true }) response:{header(name:string,value:string):void}):Promise<object>{
    if(!request.session!.permissions.includes("invoice.read")) throw new ForbiddenException({code:"INVOICE_READ_FORBIDDEN"});
    const allowed=new Set(["search","state","dueFrom","dueTo","needsAction","pageSize","cursor"]); for(const key of Object.keys(query)) if(!allowed.has(key)) throw new BadRequestException({code:"INVALID_QUERY"});
    const pageSize=Number(query.pageSize??25); if(!Number.isInteger(pageSize)||pageSize<1||pageSize>100) throw new BadRequestException({code:"INVALID_QUERY"});
    const states=(Array.isArray(query.state)?query.state:query.state?[query.state]:[]); const validStates=new Set(["draft","evidence_processing","ready_to_submit","submitted","duplicate_review_required","verified","rejected","offer_made","offer_accepted","funded","advanced","partially_repaid","repaid","past_due","defaulted","settled","cancelled"]); if(states.some((state)=>!validStates.has(state))) throw new BadRequestException({code:"INVALID_QUERY"});
    const cursor=query.cursor?this.decodeCursor(String(query.cursor)):undefined;
    const data=await this.sellerInvoices.list(organizationId,{states,needsAction:query.needsAction==="true",pageSize,...(typeof query.search==="string"?{search:query.search}:{}),...(typeof query.dueFrom==="string"?{dueFrom:query.dueFrom}:{}),...(typeof query.dueTo==="string"?{dueTo:query.dueTo}:{}),...(cursor?{cursor}: {})});
    const stateLabels:Record<string,[string,string]>={draft:["Draft","neutral"],evidence_processing:["Evidence processing","info"],ready_to_submit:["Ready to submit","success"],submitted:["Submitted","info"],duplicate_review_required:["Duplicate review","warning"],verified:["Verified","info"],rejected:["Rejected","danger"],offer_made:["Offer made","info"],offer_accepted:["Offer accepted","info"],funded:["Funded","info"],advanced:["Advanced","success"],partially_repaid:["Partially repaid","info"],repaid:["Repaid","success"],past_due:["Past due","warning"],defaulted:["Defaulted","danger"],settled:["Settled","success"],cancelled:["Cancelled","neutral"]};
    const rows=data.rows.map((row)=>{const [label,tone]=stateLabels[row.state]??[row.state,"neutral"]; const action=row.state==="draft"?{id:"continue_invoice",label:"Continue",route:`/app/organizations/${organizationId}/seller/invoices/${row.id}/evidence`,enabled:true,disabledReason:null}:row.state==="ready_to_submit"?{id:"review_submit",label:"Review and submit",route:`/app/organizations/${organizationId}/seller/invoices/${row.id}/review`,enabled:true,disabledReason:null}:null; return {invoiceId:row.id,displayReference:row.reference,buyerDisplayLabel:row.buyerLabel,amount:{baseUnits:row.amountBaseUnits,decimals:row.decimals,display:this.formatAmount(row.amountBaseUnits,row.decimals),assetCode:row.assetCode},state:{value:row.state,label,tone},dueDate:row.dueDate,dueStatus:new Date(`${row.dueDate}T00:00:00Z`).getTime()<Date.now()?"past_due":"not_due",updatedAt:row.updatedAt,route:`/app/organizations/${organizationId}/seller/invoices/${row.id}`,permittedActions:action?[action]:[]};});
    const last=data.rows.at(-1); const nextCursor=data.hasNextPage&&last?this.encodeCursor({updatedAt:last.updatedAt,id:last.id}):null; response.header("cache-control","private, no-store");
    return {page:{title:"Invoices",description:"Manage receivables from draft through settlement.",primaryAction:{id:"create_invoice",label:"Create invoice",route:`/app/organizations/${organizationId}/seller/invoices/new`,enabled:true,disabledReason:null}},summary:data.summary,filters:{applied:{search:query.search??null,states,dueFrom:query.dueFrom??null,dueTo:query.dueTo??null,needsAction:query.needsAction??null,sort:"updated_desc"},stateOptions:[]},rows,pageInfo:{pageSize,nextCursor,previousCursor:null,hasNextPage:data.hasNextPage,hasPreviousPage:Boolean(cursor)},freshness:{asOf:new Date().toISOString(),source:"transactional",lastReconciledLedger:null}};
  }

  private encodeCursor(value:{updatedAt:string;id:string}):string{const payload=Buffer.from(JSON.stringify(value)).toString("base64url");const signature=createHmac("sha256",this.config.cursorSigningSecret).update(payload).digest("base64url");return `${payload}.${signature}`;}
  private decodeCursor(value:string):{updatedAt:string;id:string}{try{const [payload,signature]=value.split(".");if(!payload||!signature)throw new Error();const expected=createHmac("sha256",this.config.cursorSigningSecret).update(payload).digest();const supplied=Buffer.from(signature,"base64url");if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw new Error();return JSON.parse(Buffer.from(payload,"base64url").toString()) as {updatedAt:string;id:string};}catch{throw new BadRequestException({code:"INVALID_QUERY"});}}
  private formatAmount(baseUnits:string,decimals:number):string{const padded=baseUnits.padStart(decimals+1,"0");const units=padded.slice(0,-decimals)||"0";const fraction=decimals?padded.slice(-decimals).replace(/0+$/,""):"";return fraction?`${units}.${fraction}`:units;}

  @Get("create-context")
  public async context(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: { header(name: string, value: string): void }): Promise<object> {
    if (!request.session!.permissions.includes("invoice.create")) throw new ForbiddenException({ code: "INVOICE_CREATE_FORBIDDEN" });
    const context = await this.origination.context(organizationId);
    if (!context) throw new NotFoundException({ code: "ORGANIZATION_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    const today = new Date().toISOString().slice(0, 10);
    return { organization: context.organization, buyerOptions: context.buyers.map((buyer) => ({ ...buyer, disabledReason: buyer.enabled ? null : "Buyer is not eligible" })), assetOptions: context.assets.map((asset) => ({ ...asset, enabled: true, disabledReason: null })), defaults: { issueDate: today, assetContract: context.assets[0]?.assetContract ?? null }, policy: { version: "sandbox-origination-v1", minTenorDays: 1, maxTenorDays: 90, referenceMaxLength: 80, descriptionMaxLength: 1000 }, permittedActions: { create: { enabled: true, disabledReason: null }, buyerDirectoryRoute: `/app/organizations/${organizationId}/seller/buyers` }, idempotency: { required: true, retentionHours: 24 } };
  }

  @Post()
  @HttpCode(201)
  public async create(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Body() command: CreateInvoiceDto, @Headers("idempotency-key") idempotencyKey: string | undefined, @Headers("x-csrf-token") csrf: string | undefined, @Headers("x-correlation-id") correlationId: string, @Res({ passthrough: true }) response: { header(name: string, value: string): void }): Promise<object> {
    if (!request.session!.permissions.includes("invoice.create")) throw new ForbiddenException({ code: "INVOICE_CREATE_FORBIDDEN" });
    if (!idempotencyKey) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
    const issue = new Date(`${command.data.issueDate}T00:00:00.000Z`);
    const due = new Date(`${command.data.dueDate}T00:00:00.000Z`);
    const tenor = Math.round((due.getTime() - issue.getTime()) / 86_400_000);
    if (tenor < 1 || tenor > 90) throw new BadRequestException({ code: "TENOR_OUTSIDE_POLICY", field: "data.dueDate" });
    const requestHash = createHash("sha256").update(JSON.stringify(command)).digest();
    try {
      const result = await this.origination.createDraft({ organizationId,actorUserId:request.session!.userId,...command.data,idempotencyKey,correlationId,requestHash });
      response.header("location", result.invoice.route);
      response.header("idempotent-replay", result.replayed ? "true" : "false");
      const { replayed: _replayed, ...contract } = result;
      return contract;
    } catch (error) {
      if (error instanceof PersistenceConflictError) throw new ConflictException({ code: error.code });
      if (error instanceof OriginationPolicyError) throw new BadRequestException({ code: error.code });
      throw error;
    }
  }
}
