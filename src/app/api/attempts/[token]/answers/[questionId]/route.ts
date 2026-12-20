import { getDb } from "@/db/client";
import { answerSchema, handler, parseBody } from "@/lib/api";
import { saveAnswer } from "@/lib/services/attempts";

/** Upsert one answer. 409 once the attempt is submitted. `[]` clears the answer. */
export const PUT = handler<{ token: string; questionId: string }>(async (req, { token, questionId }) => {
  const { selectedIndices } = await parseBody(req, answerSchema);
  return saveAnswer(getDb(), token, questionId, selectedIndices);
});
