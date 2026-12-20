import { z } from "zod";
import { getDb } from "@/db/client";
import { handler, parseQuery } from "@/lib/api";
import { env } from "@/lib/env";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { generateBank } from "@/lib/services/bank";

const query = z.object({ force: z.enum(["true", "false"]).optional() });

/**
 * Run the generation pipeline for a building. Reuses the bank when the rules hash is unchanged;
 * `?force=true` regenerates. Admin. Slow (one LLM call, ~10-15 s): paid once per rules version.
 */
export const POST = handler<{ slug: string }>(
  async (req, { slug }) => {
    const { force } = parseQuery(req, query);
    return generateBank(getDb(), slug, pipelineDepsFromEnv(env()), { force: force === "true" });
  },
  { admin: true },
);
