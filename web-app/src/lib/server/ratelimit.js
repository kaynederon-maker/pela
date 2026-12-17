const hits = new Map();
const MAX_KEYS = 10_000;

function prune(now) {
  for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
}

export function rateLimit(key, limit, windowMs = 60_000, now = Date.now()) {
  if (hits.size >= MAX_KEYS) {
    prune(now);
    if (hits.size >= MAX_KEYS && !hits.has(key)) return false;
  }
  const entry = hits.get(key);
  if (!entry || entry.reset <= now) {
    hits.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

export function clientIp(req, env = process.env) {
  if (env.TRUST_PROXY !== "1") return "local";
  const hops = (req.headers.get("x-forwarded-for") ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  return hops.at(-1) ?? "local";
}
