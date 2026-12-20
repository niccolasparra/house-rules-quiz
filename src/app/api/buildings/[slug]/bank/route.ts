import { getDb } from "@/db/client";
import { handler } from "@/lib/api";
import { getBankView } from "@/lib/services/bank";

/** Approved, review and rejected questions (with reasons) of the newest rules version. Admin. */
export const GET = handler<{ slug: string }>((_req, { slug }) => getBankView(getDb(), slug), { admin: true });
