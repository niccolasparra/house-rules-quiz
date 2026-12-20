import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";
import { createBuildingSchema, handler, parseBody } from "@/lib/api";
import { createBuilding } from "@/lib/services/bank";

/** List buildings (for the front desk selector). Admin. */
export const GET = handler(() => ({ buildings: getDb().select().from(buildings).all() }), { admin: true });

/** Register a building and its rules URL. Admin. */
export const POST = handler(
  async (req) => {
    const input = await parseBody(req, createBuildingSchema);
    return createBuilding(getDb(), input);
  },
  { admin: true, status: 201 },
);
