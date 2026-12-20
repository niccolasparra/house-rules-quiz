"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { checkBasic } from "@/lib/admin-auth";
import { getDb } from "@/db/client";
import { env } from "@/lib/env";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { AppError } from "@/lib/errors";
import { generateBank } from "@/lib/services/bank";
import { lintAskFrom, lintRules } from "@/lib/services/lint";
import { generatorsFromEnv } from "@/lib/generation/providers";

export type GenerateState = { message: string; ok: boolean } | null;

/** Generate (or reuse) a building's bank from the desk. `force` regenerates on unchanged rules. */
export async function generateAction(_prev: GenerateState, form: FormData): Promise<GenerateState> {
  // Server Functions are POSTs to the page route, so the proxy covers them; check again here so a
  // moved action can never run unprotected.
  if (checkBasic((await headers()).get("authorization"), env().ADMIN_TOKEN) !== "ok") {
    return { ok: false, message: "Not authorized" };
  }
  const slug = String(form.get("slug") ?? "");
  const force = form.get("force") === "1";
  try {
    const run = await generateBank(getDb(), slug, pipelineDepsFromEnv(env(), (m) => console.warn(m)), { force });
    revalidatePath("/desk", "layout");
    const counts = run.outcome === "reused" ? "rules unchanged, bank reused" : `${run.stats.approved} approved, ${run.stats.rejected} rejected`;
    return { ok: true, message: `${run.outcome}: ${counts}${run.warning ? `. ${run.warning}` : ""}` };
  } catch (err) {
    return { ok: false, message: err instanceof AppError ? `${err.code}: ${err.message}` : "Generation failed; see server log" };
  }
}

/** One LLM call: phrases in the served rules a guest could misread, stored on that rules version. */
export async function lintAction(_prev: GenerateState, form: FormData): Promise<GenerateState> {
  if (checkBasic((await headers()).get("authorization"), env().ADMIN_TOKEN) !== "ok") {
    return { ok: false, message: "Not authorized" };
  }
  const slug = String(form.get("slug") ?? "");
  try {
    const row = await lintRules(getDb(), slug, lintAskFrom(generatorsFromEnv(env())));
    revalidatePath("/desk", "layout");
    return { ok: true, message: `${row.items.length} finding(s) by ${row.provider}/${row.model}; ${row.dropped} dropped (quote not in the rules)` };
  } catch (err) {
    return { ok: false, message: err instanceof AppError ? `${err.code}: ${err.message}` : "Lint failed; see server log" };
  }
}
