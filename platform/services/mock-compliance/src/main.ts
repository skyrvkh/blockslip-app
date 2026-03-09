import { createServer } from "node:http";
import { createLogger } from "@blockslips/logging";
import { screen, type ScreeningRequest } from "./provider.js";

const logger = createLogger({
  service: "blockslips-mock-compliance",
  environment: process.env.NODE_ENV === "test" ? "test" : "development",
  deliveryProfile: "sandbox_testnet",
  version: "0.1.0",
});
const port = Number(process.env.PORT ?? 4100);
const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health/live") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "up", provider: "deterministic_mock" }));
    return;
  }
  if (request.method !== "POST" || request.url !== "/v1/screenings") {
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ code: "NOT_FOUND" }));
    return;
  }
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += Buffer.byteLength(chunk);
      if (size > 16_384) throw new Error("REQUEST_TOO_LARGE");
      chunks.push(Buffer.from(chunk));
    }
    const result = screen(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ScreeningRequest);
    logger.info({ providerRequestId: result.providerRequestId, result: result.result }, "fictional screening completed");
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(result));
  } catch (error) {
    logger.warn({ errorCode: error instanceof Error ? error.message : "REQUEST_INVALID" }, "fictional screening rejected");
    response.writeHead(422, { "content-type": "application/json" });
    response.end(JSON.stringify({ code: "SCREENING_REQUEST_INVALID" }));
  }
});
server.listen(port, "0.0.0.0", () => logger.info({ port }, "mock compliance provider started"));
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => server.close(() => process.exit(0)));
