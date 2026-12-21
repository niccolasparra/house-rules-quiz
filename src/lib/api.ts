import { connection } from "next/server";
import { z, ZodError } from "zod";
import { checkBearer } from "@/lib/admin-auth";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

export type ErrorBody = { error: { code: string; message: string } };

export function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } } satisfies ErrorBody, { status });
}

/**
 * Admin access: ADMIN_TOKEN as a Bearer header. Not real auth (see README).
 * With no ADMIN_TOKEN configured, admin endpoints are disabled rather than open.
 */
function requireAdmin(req: Request): void {
  const result = checkBearer(req.headers.get("authorization"), env().ADMIN_TOKEN);
  if (result === "disabled") throw new AppError(503, "ADMIN_DISABLED", "ADMIN_TOKEN is not configured on the server");
  if (result === "unauthorized") throw new AppError(401, "UNAUTHORIZED", "Missing or invalid admin token");
}

/**
 * Every route handler goes through here:
 * - `connection()` so nothing is prerendered at build time (better-sqlite3 is synchronous and
 *   would otherwise run during prerender with Cache Components on),
 * - optional admin check,
 * - one error shape: `{ error: { code, message } }`.
 */
export function handler<P extends Record<string, string> = Record<string, never>>(
  fn: (req: Request, params: P) => Promise<unknown> | unknown,
  { admin = false, status = 200 }: { admin?: boolean; status?: number } = {},
) {
  return async (req: Request, ctx: { params: Promise<P> }): Promise<Response> => {
    await connection();
    try {
      if (admin) requireAdmin(req);
      const params = await ctx.params;
      const body = await fn(req, params);
      return body instanceof Response ? body : Response.json(body, { status });
    } catch (err) {
      if (err instanceof AppError) return errorResponse(err.status, err.code, err.message);
      if (err instanceof ZodError) {
        const issue = err.issues[0];
        return errorResponse(400, "VALIDATION", `${issue.path.join(".") || "body"}: ${issue.message}`);
      }
      console.error("[api] unhandled error", err);
      return errorResponse(500, "INTERNAL", "Unexpected server error");
    }
  };
}

/** Parse a JSON body with a Zod schema. Bad JSON and schema failures become 400s. */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

/** Parse query parameters with a Zod schema. */
export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  return schema.parse(Object.fromEntries(new URL(req.url).searchParams));
}

// ---------- shared input schemas ----------

export const slugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "lowercase letters, digits and dashes")
  .max(64);

const isoDate = z.iso.date();

export const createAttemptSchema = z.object({
  buildingSlug: slugSchema,
  guestName: z.string().trim().min(1).max(120),
  reservationRef: z.string().trim().min(1).max(64),
  // Stay profile (Change 1): from the reservation; car and pet are optional answers.
  checkIn: isoDate,
  checkOut: isoDate,
  guestsCount: z.number().int().min(1).max(30),
  hasCar: z.boolean().nullable().optional(),
  hasPet: z.boolean().nullable().optional(),
});

/** The two optional start-page answers: true / false / null ("not sure"). */
export const stayAnswersSchema = z.object({ hasCar: z.boolean().nullable(), hasPet: z.boolean().nullable() });

export const answerSchema = z.object({
  selectedIndices: z.array(z.number().int().min(0).max(3)).max(4),
});

export const createBuildingSchema = z.object({
  slug: slugSchema,
  name: z.string().trim().min(1).max(120),
  rulesUrl: z.url({ protocol: /^https?$/ }),
});

export const buildingQuerySchema = z.object({ building: slugSchema });
