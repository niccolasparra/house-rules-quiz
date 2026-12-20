import { getDb } from "@/db/client";
import { createAttemptSchema, handler, parseBody } from "@/lib/api";
import { createAttempt } from "@/lib/services/attempts";

/** Create an attempt for a guest. Returns the unguessable token (as if sent in a pre-arrival email). */
export const POST = handler(
  async (req) => {
    const input = await parseBody(req, createAttemptSchema);
    const attempt = await createAttempt(getDb(), input);
    return { token: attempt.token, url: `/q/${attempt.token}`, servedFromFallback: attempt.servedFromFallback };
  },
  { status: 201 },
);
