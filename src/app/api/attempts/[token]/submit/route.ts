import { getDb } from "@/db/client";
import { handler } from "@/lib/api";
import { submitAttempt } from "@/lib/services/attempts";

/** Score and freeze the attempt. Returns per-question scores and, for missed ones, explanation + quote. */
export const POST = handler<{ token: string }>((_req, { token }) => submitAttempt(getDb(), token));
