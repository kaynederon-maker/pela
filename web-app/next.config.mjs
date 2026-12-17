import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const contract = require("./src/lib/contract.json");

const DEFAULT_RPC = { 31337: "http://127.0.0.1:8545", 11155111: "https://11155111.rpc.thirdweb.com" };
const dev = process.env.NODE_ENV !== "production";

const rpc = new URL(process.env.NEXT_PUBLIC_RPC_URL || DEFAULT_RPC[contract.chainId] || "http://127.0.0.1:8545");
const rpcOrigins = [rpc.origin, rpc.origin.replace(/^http/, "ws")];

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${rpcOrigins.join(" ")}${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(dev || rpc.protocol !== "https:" ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

export default {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};
