import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import type { RuntimeConfig } from "./runtime-config.js";
import { DatabaseProvider } from "./database.provider.js";
import { ObjectStorageProvider } from "./object-storage.provider.js";

@Controller("health")
export class HealthController {
  public constructor(
    @Inject("RuntimeConfig") private readonly config: RuntimeConfig,
    private readonly database: DatabaseProvider,
    private readonly objectStorage: ObjectStorageProvider,
  ) {}

  @Get("live")
  public live(): object {
    return {
      status: "up",
      service: this.config.service,
      version: this.config.version,
    };
  }

  @Get("ready")
  public async ready(): Promise<object> {
    const checks = { database: "up", objectStorage: "up" };
    try {
      await Promise.all([
        this.database.pool.query("SELECT 1"),
        this.objectStorage.storage.healthcheck(),
      ]);
      return {
        status: "ready",
        service: this.config.service,
        deliveryProfile: this.config.deliveryProfile,
        network: this.config.network,
        checks: { configuration: "up", ...checks },
      };
    } catch {
      throw new ServiceUnavailableException({
        status: "not_ready",
        service: this.config.service,
        deliveryProfile: this.config.deliveryProfile,
        network: this.config.network,
        checks: { configuration: "up", database: "unknown", objectStorage: "unknown" },
      });
    }
  }
}
