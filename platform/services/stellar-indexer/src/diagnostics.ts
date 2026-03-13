/** Maps operational failures to stable, non-sensitive log dimensions. */
export function indexerErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/ECONNREFUSED|connect .*refused|socket hang up|network unreachable/i.test(message)) return "DEPENDENCY_UNAVAILABLE";
  if (/Unsupported contract event schema/i.test(message)) return "EVENT_SCHEMA_UNSUPPORTED";
  if (/EVENT_PROJECTION_FAILED|projection/i.test(message)) return "EVENT_PROJECTION_FAILED";
  return error instanceof Error ? error.name : "UNKNOWN";
}
