import "reflect-metadata";
import { createBlockslipsApp } from "./app.js";
import { loadRuntimeConfig } from "./runtime-config.js";

const config = loadRuntimeConfig();
const app = await createBlockslipsApp(config);
await app.listen(config.port, config.host);
