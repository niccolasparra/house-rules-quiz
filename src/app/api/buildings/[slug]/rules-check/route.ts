import { z } from "zod";
import { getDb } from "@/db/client";
import { handler, parseQuery } from "@/lib/api";
import { tagAskFrom } from "@/lib/changes/tags";
import { env } from "@/lib/env";
import { generatorsFromEnv } from "@/lib/generation/providers";
import { rulesCheck } from "@/lib/services/rules-check";

const query = z.object({ dryRun: z.enum(["true", "false"]).optional() });

/**
 * Rules check (Change 1). Admin. Fetches the rules; if they changed, stores the new version, its tagged
 * units and the changes, and queues one update per affected guest. `?dryRun=true` reports the same without
 * writing anything. Meant to be called weekly by an external scheduler. Does not regenerate the question bank.
 */
export const POST = handler<{ slug: string }>(
  async (req, { slug }) => {
    const { dryRun } = parseQuery(req, query);
    return rulesCheck(getDb(), slug, { tagAsk: tagAskFrom(generatorsFromEnv(env())) }, { dryRun: dryRun === "true" });
  },
  { admin: true },
);
