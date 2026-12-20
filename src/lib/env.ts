import { z } from "zod";

/**
 * The only place that reads process.env. Validated once, lazily, so importing a
 * module never crashes a test that does not need config.
 * Secrets are never logged: use maskSecret() for anything shown in /api/status.
 */

const provider = z.enum(["groq", "google", "anthropic", "mock"]);
export type ProviderName = z.infer<typeof provider>;

const optionalString = z
  .string()
  .trim()
  .transform((s) => (s === "" ? undefined : s))
  .optional();

const KEY_FOR: Record<Exclude<ProviderName, "mock">, string> = {
  groq: "GROQ_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

const schema = z
  .object({
    DATABASE_PATH: z.string().trim().min(1).default("./data/briefed.db"),
    ADMIN_TOKEN: optionalString,

    HARBOR_LOFTS_RULES_URL: z.url().optional().or(z.literal("").transform(() => undefined)),
    PINE_COURT_RULES_URL: z.url().optional().or(z.literal("").transform(() => undefined)),

    LLM_PROVIDER: provider.default("mock"),
    LLM_MODEL: optionalString,
    LLM_FALLBACK_PROVIDER: provider.optional().or(z.literal("").transform(() => undefined)),
    LLM_FALLBACK_MODEL: optionalString,

    VERIFIER: z.enum(["none", "llm", "jev"]).default("none"),

    GROQ_API_KEY: optionalString,
    GOOGLE_GENERATIVE_AI_API_KEY: optionalString,
    ANTHROPIC_API_KEY: optionalString,
    OPENROUTER_API_KEY: optionalString,

    LANGFUSE_PUBLIC_KEY: optionalString,
    LANGFUSE_SECRET_KEY: optionalString,
    LANGFUSE_BASE_URL: optionalString,
  })
  .superRefine((env, ctx) => {
    const check = (p: ProviderName | undefined, model: string | undefined, modelVar: string) => {
      if (!p || p === "mock") return;
      if (!model) {
        ctx.addIssue({ code: "custom", path: [modelVar], message: `${modelVar} is required when provider is ${p}` });
      }
      const keyVar = KEY_FOR[p] as keyof typeof env;
      if (!env[keyVar]) {
        ctx.addIssue({ code: "custom", path: [keyVar], message: `${keyVar} is required when provider is ${p}` });
      }
    };
    check(env.LLM_PROVIDER, env.LLM_MODEL, "LLM_MODEL");
    check(env.LLM_FALLBACK_PROVIDER, env.LLM_FALLBACK_MODEL, "LLM_FALLBACK_MODEL");
    if (env.VERIFIER === "jev" && !env.OPENROUTER_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["OPENROUTER_API_KEY"], message: "OPENROUTER_API_KEY is required when VERIFIER is jev" });
    }
  });

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** "gsk_abcdef123456" -> "gsk_…3456". Never returns more than the last 4 chars. */
export function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  if (value.length <= 8) return "••••";
  const prefix = value.match(/^[a-z]{2,5}[-_]/i)?.[0] ?? "";
  return `${prefix}…${value.slice(-4)}`;
}
