import { Module, type Type } from "@nestjs/common";
import { HealthController } from "./health.controller.js";
import { PlatformContextController } from "./platform-context.controller.js";
import type { RuntimeConfig } from "./runtime-config.js";
import { DatabaseProvider } from "./database.provider.js";
import { SandboxAuthGuard } from "./auth.js";
import { SessionController } from "./session.controller.js";
import { InvoiceController } from "./invoice.controller.js";
import { EvidenceController } from "./evidence.controller.js";
import { ObjectStorageProvider } from "./object-storage.provider.js";
import { SubmissionController } from "./submission.controller.js";
import { VerificationController } from "./verification.controller.js";
import { OfferController } from "./offer.controller.js";
import { FundingController } from "./funding.controller.js";
import { RepaymentController } from "./repayment.controller.js";
import { ComplianceController } from "./compliance.controller.js";
import { ComplianceProvider } from "./compliance-provider.js";
import { ReconciliationController } from "./reconciliation.controller.js";
import { PortfolioController } from "./portfolio.controller.js";
import { IntegrationController } from "./integration.controller.js";
import { PoolController } from "./pool.controller.js";
import { ChainIntentController } from "./chain-intent.controller.js";
import { ChainIntentService } from "./chain-intent.service.js";

export function createAppModule(config: RuntimeConfig): Type<unknown> {
  @Module({
    controllers: [HealthController, PlatformContextController, SessionController, InvoiceController, EvidenceController, SubmissionController, VerificationController, OfferController, FundingController, RepaymentController, ComplianceController, ReconciliationController, PortfolioController, IntegrationController, PoolController, ChainIntentController],
    providers: [{ provide: "RuntimeConfig", useValue: config }, DatabaseProvider, ObjectStorageProvider, SandboxAuthGuard, ComplianceProvider, ChainIntentService],
  })
  class AppModule {}

  return AppModule;
}
