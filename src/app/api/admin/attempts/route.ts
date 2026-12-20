import { getDb } from "@/db/client";
import { buildingQuerySchema, handler, parseQuery } from "@/lib/api";
import { latestAttemptsPerGuest } from "@/lib/services/admin";

/** Latest attempt per guest, with the rules to brief at check-in. Admin. */
export const GET = handler(
  async (req) => {
    const { building } = parseQuery(req, buildingQuerySchema);
    return { attempts: await latestAttemptsPerGuest(getDb(), building) };
  },
  { admin: true },
);
