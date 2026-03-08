import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { Pool } from "pg";
import type { RuntimeConfig } from "./runtime-config.js";

@Injectable()
export class DatabaseProvider implements OnApplicationShutdown {
  public readonly pool: Pool;
  public constructor(@Inject("RuntimeConfig") config: RuntimeConfig) { this.pool = new Pool({ connectionString: config.databaseUrl, max: 10 }); }
  public async onApplicationShutdown(): Promise<void> { await this.pool.end(); }
}
