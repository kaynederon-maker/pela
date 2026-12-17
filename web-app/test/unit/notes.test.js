import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePacked, keccak256 } from "viem";
import { cleanNote, hashNote, isSalt, newSalt, sameHash } from "../../src/lib/notes.js";
import { decrypt, encrypt, importSeedNotes, notesKey, PENDING_GRACE_MS } from "../../src/lib/server/notes.js";
import { openRepo } from "../../src/lib/server/profiles.js";
import { appDomain, checkProductionEnv } from "../../src/lib/server/config.js";

const KEY = notesKey({ SESSION_SECRET: "s".repeat(32) });
const AUTHOR = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

test("hashNote matches Solidity keccak256(abi.encodePacked(bytes32 salt, string note))", () => {
  const salt = newSalt();
  const note = "Rabies booster given. Next one in 12 months 🐕";
  assert.equal(hashNote(salt, note), keccak256(encodePacked(["bytes32", "string"], [salt, note])));
  assert.notEqual(hashNote(newSalt(), note), hashNote(salt, note), "each salt gives a different fingerprint");
});

test("note and salt validation", () => {
  assert.equal(isSalt(newSalt()), true);
  assert.equal(isSalt("0x1234"), false);
  assert.equal(cleanNote("  hello "), "hello");
  assert.equal(cleanNote("   "), null);
  assert.equal(cleanNote("x".repeat(281)), null);
  assert.equal(cleanNote({ note: "x" }), null);
  assert.equal(sameHash("0xAB", "0xab"), true);
});

test("notes key: NOTES_KEY wins, otherwise derived from SESSION_SECRET, otherwise refuse", () => {
  assert.equal(notesKey({ NOTES_KEY: "ab".repeat(32) }).toString("hex"), "ab".repeat(32));
  assert.throws(() => notesKey({ NOTES_KEY: "abcd" }));
  assert.throws(() => notesKey({}));
  assert.equal(KEY.length, 32);
});

test("encryption round-trips and detects tampering or a moved ciphertext", () => {
  const sealed = encrypt(KEY, "Diagnosed: secret condition", "0xaaa");
  assert.ok(!sealed.includes("secret"));
  assert.equal(decrypt(KEY, sealed, "0xaaa"), "Diagnosed: secret condition");
  assert.throws(() => decrypt(KEY, sealed, "0xbbb"), "bound to its hash");
  const [iv, tag, body] = sealed.split(".");
  const flipped = Buffer.from(body, "base64url");
  flipped[0] ^= 1;
  assert.throws(() => decrypt(KEY, [iv, tag, flipped.toString("base64url")].join("."), "0xaaa"));
});

test("note store keeps live notes and truly deletes withdrawn or replaced ones", () => {
  const { notes } = openRepo(":memory:", { notesKey: KEY });
  const t0 = 10_000_000;
  const a = { salt: newSalt(), note: "First visit" };
  const b = { salt: newSalt(), note: "Corrected visit" };
  const hashA = hashNote(a.salt, a.note);
  const hashB = hashNote(b.salt, b.note);
  notes.put({ hash: hashA, petId: 1, author: AUTHOR, ...a }, t0);
  notes.put({ hash: hashB, petId: 1, author: AUTHOR, ...b }, t0);
  assert.equal(notes.get(hashA).note, "First visit");

  assert.equal(notes.purge(1, [hashB], [], t0 + 1000), 0, "fresh notes wait for their transaction");
  assert.equal(notes.purge(1, [hashB], [], t0 + PENDING_GRACE_MS + 1), 1);
  assert.equal(notes.get(hashA), null, "replaced note is gone from the database");
  assert.equal(notes.get(hashB).note, "Corrected visit");

  assert.equal(notes.purge(1, [], [hashB], t0 + 1), 1, "a withdrawn stamp's note goes at once, however new");
  assert.equal(notes.get(hashB), null, "withdrawn note is gone from the database");
});

test("seed notes from the deploy script are imported once, only for the matching contract", () => {
  const { notes } = openRepo(":memory:", { notesKey: KEY });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pela-seed-"));
  const file = path.join(dir, "seed.json");
  const contract = { chainId: 31337, address: "0x5FbDB2315678afecb367f032d93F642f64180aa3" };
  const salt = newSalt();
  const good = { petId: 1, note: "Nailed the recall drill.", salt, hash: hashNote(salt, "Nailed the recall drill.") };
  const forged = { petId: 1, note: "Forged", salt, hash: good.hash };
  const write = (address) => fs.writeFileSync(file, JSON.stringify({ chainId: 31337, address, author: AUTHOR, notes: [good, forged] }));

  write("0x0000000000000000000000000000000000000001");
  assert.equal(importSeedNotes(notes, file, contract), 0);
  write(contract.address.toLowerCase());
  assert.equal(importSeedNotes(notes, file, contract), 1, "the note whose hash doesn't match is skipped");
  assert.equal(fs.existsSync(file), false);
  assert.equal(notes.get(good.hash).note, "Nailed the recall drill.");
});

test("production refuses to run without APP_DOMAIN, and never trusts the Host header", () => {
  const req = { headers: new Headers({ host: "evil.example" }) };
  assert.equal(appDomain(req, { NODE_ENV: "development" }), "evil.example");
  assert.equal(appDomain(req, { NODE_ENV: "production", APP_DOMAIN: "pela.example.com" }), "pela.example.com");
  assert.throws(() => appDomain(req, { NODE_ENV: "production" }));

  assert.deepEqual(checkProductionEnv({ NODE_ENV: "development" }), []);
  assert.equal(checkProductionEnv({ NODE_ENV: "production" }).length, 2);
  assert.deepEqual(checkProductionEnv({ NODE_ENV: "production", SESSION_SECRET: "s".repeat(32), APP_DOMAIN: "pela.example.com" }), []);
});
