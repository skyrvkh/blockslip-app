import { Module, type Type } from "@nestjs/common";
import { HealthController } from "./health.controller.js";
import { PlatformContextController } from "./platform-context.controller.js";
import type { RuntimeConfig } from "./runtime-config.js";

export function createAppModule(config: RuntimeConfig): Type<unknown> {
  @Module({
    controllers: [HealthController, PlatformContextController],
    providers: [{ provide: "RuntimeConfig", useValue: config }],
  })
  class AppModule {}

  return AppModule;
}
