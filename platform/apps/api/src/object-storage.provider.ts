import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { PrivateObjectStorage } from "@blockslips/documents";
import type { RuntimeConfig } from "./runtime-config.js";

@Injectable()
export class ObjectStorageProvider implements OnModuleInit {
  public readonly storage: PrivateObjectStorage;

  public constructor(@Inject("RuntimeConfig") config: RuntimeConfig) {
    this.storage = new PrivateObjectStorage(config.objectStorage);
  }

  public async onModuleInit(): Promise<void> {
    await this.storage.ensureBucket();
  }
}
