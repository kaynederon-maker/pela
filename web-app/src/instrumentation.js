export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkProductionEnv } = await import("./lib/server/config.js");
  const problems = checkProductionEnv();
  if (problems.length) {
    console.error(`[pela] Refusing to start:\n  - ${problems.join("\n  - ")}`);
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production" && process.env.TRUST_PROXY !== "1") {
    console.warn("[pela] TRUST_PROXY is not set, so every client shares one rate-limit bucket. Set it behind your reverse proxy.");
  }
}
