export function appDomain(req, env = process.env) {
  if (env.APP_DOMAIN) return env.APP_DOMAIN;
  if (env.NODE_ENV === "production") throw new Error("APP_DOMAIN must be set in production");
  return req.headers.get("host");
}

export function checkProductionEnv(env = process.env) {
  if (env.NODE_ENV !== "production") return [];
  const problems = [];
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) problems.push("SESSION_SECRET must be 32+ characters");
  if (!env.APP_DOMAIN) problems.push("APP_DOMAIN must be set to the host people sign in on");
  if (env.NOTES_KEY && !/^[0-9a-f]{64}$/i.test(env.NOTES_KEY)) problems.push("NOTES_KEY must be 64 hex characters");
  return problems;
}
