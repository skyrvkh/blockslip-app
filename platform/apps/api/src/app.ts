import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { createLogger, runtimeTelemetry } from "@blockslips/logging";
import { catchError, throwError } from "rxjs";
import { createAppModule } from "./app.module.js";
import type { RuntimeConfig } from "./runtime-config.js";

const correlationPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export async function createBlockslipsApp(config: RuntimeConfig): Promise<NestFastifyApplication> {
  const logger = createLogger({ service: config.service, environment: config.environment, deliveryProfile: config.deliveryProfile, version: config.version });
  const telemetry = runtimeTelemetry(config.service);
  const adapter = new FastifyAdapter({ logger: false, trustProxy: true });
  const app = await NestFactory.create<NestFastifyApplication>(createAppModule(config), adapter, { logger: false, abortOnError: false });
  const fastify = adapter.getInstance();
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  const errorLoggingInterceptor: NestInterceptor = {
    intercept(context: ExecutionContext, next: CallHandler) {
      return next.handle().pipe(catchError((error: Error & { code?: string; status?: number }) => {
        const request = context.switchToHttp().getRequest<{ headers: Record<string, unknown>; method: string; routeOptions?: { url?: string } }>();
        const statusCode = error.status ?? 500;
        const details = {
          correlationId: request.headers["x-correlation-id"],
          method: request.method,
          route: request.routeOptions?.url,
          statusCode,
          errorType: error.name,
          errorCode: error.code ?? "UNCLASSIFIED_ERROR",
          ...(config.environment === "development" && error.stack
            ? { errorFrames: error.stack.split("\n").slice(1, 4).map((frame) => frame.trim()) }
            : {}),
        };
        if (statusCode >= 500) logger.error(details, "request failed");
        else logger.warn(details, "request rejected");
        return throwError(() => error);
      }));
    },
  };
  app.useGlobalInterceptors(errorLoggingInterceptor);

  fastify.addHook("onRequest", async (request, reply) => {
    const supplied = request.headers["x-correlation-id"];
    const candidate = Array.isArray(supplied) ? supplied[0] : supplied;
    const correlationId = candidate && correlationPattern.test(candidate) ? candidate : randomUUID();
    request.headers["x-correlation-id"] = correlationId;
    void reply.header("x-correlation-id", correlationId);
    (request as typeof request & { startedAt: bigint }).startedAt = process.hrtime.bigint();
  });
  fastify.addHook("preHandler", async (request) => {
    (request as typeof request & { telemetryOperation?:ReturnType<ReturnType<typeof runtimeTelemetry>["start"]> }).telemetryOperation=telemetry.start("http.server.request",{
      "http.request.method":request.method,
      "http.route":request.routeOptions.url,
      "deployment.environment.name":config.environment,
      "blockslips.delivery_profile":config.deliveryProfile,
    });
  });
  fastify.addHook("onResponse", async (request, reply) => {
    const startedAt = (request as typeof request & { startedAt?: bigint }).startedAt ?? process.hrtime.bigint();
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info({
      correlationId: request.headers["x-correlation-id"],
      method: request.method,
      route: request.routeOptions.url,
      statusCode: reply.statusCode,
      durationMs,
    }, "request completed");
    (request as typeof request & { telemetryOperation?:ReturnType<ReturnType<typeof runtimeTelemetry>["start"]> }).telemetryOperation?.end(reply.statusCode>=500?"failed":reply.statusCode>=400?"rejected":"success",{"http.response.status_code":reply.statusCode});
  });

  app.enableShutdownHooks();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
