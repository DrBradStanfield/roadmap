import { isRouteErrorResponse } from "react-router";

export const ROUTE_PREFIXES: readonly string[] = [
  ".well-known", "api", "app", "auth", "healthz", "mcp", "reminders-v2", "roadmap", "webhooks",
];

// Keep reporting misses at "/" and under our own prefixes.
export function isUnservedProbe(error: unknown, request: Request): boolean {
  if (!isRouteErrorResponse(error) || error.status !== 404) return false;
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  // Router matching is case-insensitive, so /API/x is a miss under our "api" prefix.
  const first = new URL(request.url).pathname.split("/")[1].toLowerCase();
  return first !== "" && !ROUTE_PREFIXES.includes(first);
}
