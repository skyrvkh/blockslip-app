import "reflect-metadata";
import { startTelemetry } from "@blockslips/logging";
import { createBlockslipsApp } from "./app.js";
import { loadRuntimeConfig } from "./runtime-config.js";

const config = loadRuntimeConfig();
const telemetry=startTelemetry({service:config.service,environment:config.environment,deliveryProfile:config.deliveryProfile,version:config.version});
const app = await createBlockslipsApp(config);
await app.listen(config.port, config.host);
for(const signal of["SIGTERM","SIGINT"]as const)process.once(signal,()=>{void telemetry.shutdown();});
