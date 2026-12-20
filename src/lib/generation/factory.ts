import type { Env } from "../env";
import type { PipelineDeps } from "./pipeline";
import { generatorsFromEnv } from "./providers";
import { llmVerifier, noneVerifier, type Verifier } from "./verifier";

/** Build the provider chain and verifier from validated config. */
export function pipelineDepsFromEnv(
  env: Env,
  log: (message: string) => void = (m) => console.warn(m),
): Pick<PipelineDeps, "generators" | "verifier" | "log"> {
  const generators = generatorsFromEnv(env);
  let verifier: Verifier = noneVerifier;
  if (env.VERIFIER === "llm") {
    const model = generators.find((g) => g.languageModel)?.languageModel;
    if (model) verifier = llmVerifier(model, log);
    else log("[pipeline] VERIFIER=llm but no real provider is configured; using verifier 'none'");
  }
  return { generators, verifier, log };
}
