import { petAccess, read } from "@/lib/chain";
import { rateLimit } from "@/lib/server/ratelimit";
import { fail, handle, ok, repo, sessionAddress } from "@/lib/server/api";

export const dynamic = "force-dynamic";

export const GET = handle(async (_req, { params }) => {
  const me = await sessionAddress();
  if (!me) return fail("Please sign in", 401);
  if (!rateLimit(`notes-read:${me}`, 120)) return fail("Too many requests, slow down a little", 429);

  const { id } = await params;
  if (!/^\d{1,15}$/.test(id) || id === "0") return fail("Invalid pet", 400);
  const petId = Number(id);

  const access = await petAccess(petId, me).catch(() => null);
  if (!access) return fail("Pet not found", 404);
  if (!access.canRead) return fail("Only the owner, their vets and admins can read these notes", 403);

  const ids = await read("getPetLogIds", [BigInt(petId)]);
  const logs = await Promise.all(ids.map(async (logId) => ({ id: Number(logId), ...(await read("getCareLog", [logId])) })));
  const live = logs.filter((l) => l.active);

  const store = repo().notes;
  store.purge(petId, live.map((l) => l.noteHash), logs.filter((l) => !l.active).map((l) => l.noteHash));

  const notes = {};
  for (const log of live) {
    const found = store.get(log.noteHash);
    if (found && found.petId === petId) notes[log.id] = { note: found.note, salt: found.salt };
  }
  return ok({ notes });
});
