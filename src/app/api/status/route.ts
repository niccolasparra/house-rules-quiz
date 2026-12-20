import { getDb } from "@/db/client";
import { handler } from "@/lib/api";
import { env } from "@/lib/env";
import { status } from "@/lib/services/admin";

/** Active provider, fallback, masked keys, last generation run per building. Admin. */
export const GET = handler(() => status(getDb(), env()), { admin: true });
