/** Next.js calls this once per server start. Tracing is Node-only and off without Langfuse keys. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ env }, { initTelemetry }] = await Promise.all([import("@/lib/env"), import("@/lib/telemetry")]);
  if (initTelemetry(env())) console.log("[telemetry] Langfuse tracing on");
}
