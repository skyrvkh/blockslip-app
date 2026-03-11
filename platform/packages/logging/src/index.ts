import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { startTelemetry } from "./telemetry.js";

export const privacyRedactionPaths = Object.freeze([
  "authorization",
  "cookie",
  "headers.authorization",
  "headers.cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "password",
  "secret",
  "privateKey",
  "seedPhrase",
  "accessToken",
  "refreshToken",
  "signedXdr",
  "unsignedXdr",
  "xdr",
  "envelopeXdr",
  "headers.xdr",
  "email",
  "document",
  "documentBytes",
  "kyc",
  "taxId",
]);

export type LoggerContext = Readonly<{
  service: string;
  environment: "development" | "test" | "production";
  deliveryProfile: "sandbox_testnet";
  version: string;
}>;

export function createLogger(context: LoggerContext, options: LoggerOptions = {}, destination?: DestinationStream): Logger {
  startTelemetry(context);
  const configuration: LoggerOptions = {
    level: process.env.LOG_LEVEL ?? "info",
    base: context,
    messageKey: "message",
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...privacyRedactionPaths],
      censor: "[REDACTED]",
    },
    ...options,
  };
  return destination ? pino(configuration, destination) : pino(configuration);
}
export * from "./telemetry.js";
