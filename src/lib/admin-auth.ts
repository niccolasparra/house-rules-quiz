/**
 * The one admin check, shared by the REST API (Bearer) and the desk pages (HTTP Basic).
 * Both compare against ADMIN_TOKEN in constant time. Not real auth: no users, roles or sessions.
 */
import { timingSafeEqual } from "node:crypto";

export type AdminCheck = "ok" | "disabled" | "unauthorized";

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** `Authorization: Bearer <ADMIN_TOKEN>`. */
export function checkBearer(header: string | null, adminToken: string | undefined): AdminCheck {
  if (!adminToken) return "disabled";
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  return token && safeEqual(token, adminToken) ? "ok" : "unauthorized";
}

/** `Authorization: Basic base64(user:password)`; any username, password = ADMIN_TOKEN. */
export function checkBasic(header: string | null, adminToken: string | undefined): AdminCheck {
  if (!adminToken) return "disabled";
  const encoded = header?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i)?.[1];
  if (!encoded) return "unauthorized";
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return "unauthorized";
  return safeEqual(decoded.slice(colon + 1), adminToken) ? "ok" : "unauthorized";
}
