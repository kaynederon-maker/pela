import path from "node:path";
import { cookies } from "next/headers";
import pela from "../contract.json";
import { importSeedNotes, notesKey } from "./notes.js";
import { openRepo } from "./profiles.js";
import { SESSION_COOKIE, getSecret, verifySession } from "./session.js";

export const SEED_NOTES_FILE = ".pela-seed-notes.json";

function openDefaultRepo() {
  const r = openRepo(process.env.DB_PATH || path.join(process.cwd(), "pela.db"), { notesKey: notesKey() });
  importSeedNotes(r.notes, path.join(process.cwd(), SEED_NOTES_FILE), pela);
  return r;
}

export const repo = () => (globalThis.__pelaRepo ??= openDefaultRepo());

export const ok = (data, status = 200) => Response.json({ success: true, data, error: null }, { status });
export const fail = (error, status, details) =>
  Response.json({ success: false, data: null, error, ...(details && { details }) }, { status });

export async function sessionAddress() {
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value, getSecret());
}

export const handle = (fn) => async (req, ctx) => {
  try {
    return await fn(req, ctx);
  } catch (err) {
    console.error(`[pela] ${req.method} ${new URL(req.url).pathname}`, err);
    return fail("Something went wrong on our side", 500);
  }
};
