import { petAccess } from "@/lib/chain";
import { cleanNote, hashNote, isSalt, MAX_NOTE } from "@/lib/notes";
import { rateLimit } from "@/lib/server/ratelimit";
import { fail, handle, ok, repo, sessionAddress } from "@/lib/server/api";

export const dynamic = "force-dynamic";

export const POST = handle(async (req) => {
  const me = await sessionAddress();
  if (!me) return fail("Please sign in", 401);
  if (!rateLimit(`notes:${me}`, 30)) return fail("Too many requests, slow down a little", 429);

  const body = await req.json().catch(() => null);
  const note = cleanNote(body?.note);
  const petId = Number(body?.petId);
  if (!note) return fail(`Write a note of 1 to ${MAX_NOTE} characters`, 400);
  if (!isSalt(body?.salt)) return fail("Invalid salt", 400);
  if (!Number.isSafeInteger(petId) || petId < 1) return fail("Invalid pet", 400);

  const access = await petAccess(petId, me).catch(() => null);
  if (!access) return fail("Pet not found", 404);
  if (!access.canWrite) return fail("You need a visa for this pet to write its stamps", 403);

  const hash = hashNote(body.salt, note);
  repo().notes.put({ hash, petId, author: me, salt: body.salt, note });
  return ok({ hash }, 201);
});
