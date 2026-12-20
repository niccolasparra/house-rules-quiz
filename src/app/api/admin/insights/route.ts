import { getDb } from "@/db/client";
import { buildingQuerySchema, handler, parseQuery } from "@/lib/api";
import { insights } from "@/lib/services/admin";

/** Most-missed questions and sections, most-chosen wrong option. Admin. */
export const GET = handler(
  async (req) => {
    const { building } = parseQuery(req, buildingQuerySchema);
    return insights(getDb(), building);
  },
  { admin: true },
);
