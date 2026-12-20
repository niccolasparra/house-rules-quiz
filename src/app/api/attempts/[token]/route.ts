import { getDb } from "@/db/client";
import { handler } from "@/lib/api";
import { getAttemptView } from "@/lib/services/attempts";

/** The attempt with its questions and saved answers. Correct answers only after submit. */
export const GET = handler<{ token: string }>((_req, { token }) => getAttemptView(getDb(), token));
