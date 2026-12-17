import fs from "node:fs";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { hashNote, isSalt, sameHash } from "../notes.js";

export const PENDING_GRACE_MS = 15 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stamp_notes (
  hash       TEXT PRIMARY KEY,
  pet_id     INTEGER NOT NULL,
  author     TEXT NOT NULL,
  salt       TEXT NOT NULL,
  cipher     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stamp_notes_pet ON stamp_notes (pet_id);`;

export function notesKey(env = process.env) {
  if (env.NOTES_KEY) {
    const key = Buffer.from(env.NOTES_KEY, "hex");
    if (key.length !== 32) throw new Error("NOTES_KEY must be 64 hex characters (32 bytes)");
    return key;
  }
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("Set NOTES_KEY, or SESSION_SECRET with 32+ characters");
  return Buffer.from(hkdfSync("sha256", secret, "pela", "stamp-notes", 32));
}

export function encrypt(key, plain, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(key, sealed, aad) {
  const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

export function createNoteStore(db, key) {
  db.exec(SCHEMA);
  const q = {
    put: db.prepare("INSERT OR IGNORE INTO stamp_notes (hash, pet_id, author, salt, cipher, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
    get: db.prepare("SELECT * FROM stamp_notes WHERE hash = ?"),
    forPet: db.prepare("SELECT hash, created_at FROM stamp_notes WHERE pet_id = ?"),
    remove: db.prepare("DELETE FROM stamp_notes WHERE hash = ?"),
  };

  return {
    put({ hash, petId, author, salt, note }, now = Date.now()) {
      const h = hash.toLowerCase();
      q.put.run(h, petId, author.toLowerCase(), salt, encrypt(key, note, h), now);
    },
    get(hash) {
      const row = q.get.get(hash.toLowerCase());
      if (!row) return null;
      try {
        return { note: decrypt(key, row.cipher, row.hash), salt: row.salt, petId: row.pet_id, author: row.author };
      } catch {
        return null;
      }
    },
    purge(petId, keepHashes, dropHashes = [], now = Date.now()) {
      const keep = new Set(keepHashes.map((h) => h.toLowerCase()));
      const drop = new Set(dropHashes.map((h) => h.toLowerCase()));
      let removed = 0;
      for (const row of q.forPet.all(petId)) {
        if (keep.has(row.hash)) continue;
        if (!drop.has(row.hash) && now - row.created_at < PENDING_GRACE_MS) continue;
        removed += q.remove.run(row.hash).changes;
      }
      return removed;
    },
  };
}

export function importSeedNotes(store, file, contract) {
  if (!fs.existsSync(file)) return 0;
  const seed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (seed.chainId !== contract.chainId || seed.address?.toLowerCase() !== contract.address.toLowerCase()) return 0;
  let count = 0;
  for (const n of seed.notes ?? []) {
    if (!isSalt(n.salt) || !sameHash(hashNote(n.salt, n.note), n.hash)) continue;
    store.put({ hash: n.hash, petId: n.petId, author: seed.author, salt: n.salt, note: n.note }, 0);
    count++;
  }
  fs.rmSync(file);
  return count;
}
