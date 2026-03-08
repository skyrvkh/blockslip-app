import { Module, type Type } from "@nestjs/common";
import { HealthController } from "./health.controller.js";
import { PlatformContextController } from "./platform-context.controller.js";
import type { RuntimeConfig } from "./runtime-config.js";
import { DatabaseProvider } from "./database.provider.js";
import { SandboxAuthGuard } from "./auth.js";
import { SessionController } from "./session.controller.js";
import { InvoiceController } from "./invoice.controller.js";

export function createAppModule(config: RuntimeConfig): Type<unknown> {
  @Module({
    controllers: [HealthController, PlatformContextController, SessionController, InvoiceController],
    providers: [{ provide: "RuntimeConfig", useValue: config }, DatabaseProvider, SandboxAuthGuard],
  })
  class AppModule {}

  return AppModule;
}
