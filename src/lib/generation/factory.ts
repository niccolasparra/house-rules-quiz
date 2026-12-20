import type { Env } from "../env";
import type { PipelineDeps } from "./pipeline";
import { generatorsFromEnv } from "./providers";
import { jevVerifier } from "./jev";
import { llmVerifier, noneVerifier, unavailableVerifier, type Verifier } from "./verifier";

/** Build the provider chain and verifier from validated config. */
export function pipelineDepsFromEnv(
  env: Env,
  log: (message: string) => void = (m) => console.warn(m),
): Pick<PipelineDeps, "generators" | "verifier" | "log"> {
  const generators = generatorsFromEnv(env);
  let verifier: Verifier = noneVerifier;
  const models = generators.flatMap((g) =>
    g.languageModel
      ? [{ label: `${g.provider}/${g.model}`, provider: g.provider, model: g.languageModel, providerOptions: g.providerOptions }]
      : [],
  );
  const llm = models.length > 0 ? llmVerifier(models, log) : null;
  if (env.VERIFIER === "llm") {
    if (llm) verifier = llm;
    else log("[pipeline] VERIFIER=llm but no real provider is configured; using verifier 'none'");
  } else if (env.VERIFIER === "jev") {
    // env.ts guarantees the key. Jev falls back to the llm verifier, or to review-everything if there is none.
    verifier = jevVerifier({ apiKey: env.OPENROUTER_API_KEY!, fallback: llm ?? unavailableVerifier, log });
  }
  return { generators, verifier, log };
}
