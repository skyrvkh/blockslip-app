import { Controller, Get, Inject } from "@nestjs/common";
import type { RuntimeConfig } from "./runtime-config.js";

@Controller("health")
export class HealthController {
  public constructor(@Inject("RuntimeConfig") private readonly config: RuntimeConfig) {}

  @Get("live")
  public live(): object {
    return {
      status: "up",
      service: this.config.service,
      version: this.config.version,
    };
  }

  @Get("ready")
  public ready(): object {
    return {
      status: "ready",
      service: this.config.service,
      deliveryProfile: this.config.deliveryProfile,
      network: this.config.network,
      checks: {
        configuration: "up",
      },
    };
  }
}
