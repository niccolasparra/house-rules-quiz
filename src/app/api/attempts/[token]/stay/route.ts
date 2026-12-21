import { getDb } from "@/db/client";
import { handler, parseBody, stayAnswersSchema } from "@/lib/api";
import { saveStayAnswers } from "@/lib/services/attempts";

/** The guest's optional answers on the start page: car and pet or service animal (true / false / null = not sure). */
export const PUT = handler<{ token: string }>(async (req, { token }) =>
  saveStayAnswers(getDb(), token, await parseBody(req, stayAnswersSchema)),
);
