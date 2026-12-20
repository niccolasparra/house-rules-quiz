import { getDb } from "@/db/client";
import { handler } from "@/lib/api";
import { retakeAttempt } from "@/lib/services/attempts";

/** New attempt linked to this one (which is kept). Only after submit. */
export const POST = handler<{ token: string }>(
  (_req, { token }) => {
    const attempt = retakeAttempt(getDb(), token);
    return { token: attempt.token, url: `/q/${attempt.token}`, previousAttemptId: attempt.previousAttemptId };
  },
  { status: 201 },
);
