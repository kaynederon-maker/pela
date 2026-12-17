import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, stringToHex, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { createSiweMessage } from "viem/siwe";
import { hashNote, newSalt } from "../../src/lib/notes.js";

const BASE = process.env.PELA_URL ?? "http://localhost:3000";
const RPC = process.env.PELA_RPC ?? "http://127.0.0.1:8545";
const pela = JSON.parse(readFileSync(new URL("../../src/lib/contract.json", import.meta.url)));
const contract = { address: pela.address, abi: pela.abi };
const admin = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const vet = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const owner = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const stranger = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");

const chain = createPublicClient({ chain: hardhat, transport: http(RPC) });
const read = (functionName, args = []) => chain.readContract({ ...contract, functionName, args });
async function send(account, functionName, args) {
  const wallet = createWalletClient({ account, chain: hardhat, transport: http(RPC) });
  const hash = await wallet.writeContract({ ...contract, functionName, args });
  const receipt = await chain.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");
  return { receipt, tx: await chain.getTransaction({ hash }) };
}

async function call(path, { method = "GET", body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body && { "Content-Type": "application/json" }), ...(cookie && { Cookie: cookie }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function signIn(account) {
  const { json } = await fetch(BASE + "/api/auth/nonce").then(async (r) => ({ json: await r.json() }));
  const message = createSiweMessage({
    domain: new URL(BASE).host, address: account.address, uri: BASE, version: "1", chainId: 31337, nonce: json.data.nonce, issuedAt: new Date(),
  });
  const res = await fetch(BASE + "/api/auth/verify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, signature: await account.signMessage({ message }) }),
  });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function writeStamp(cookie, account, petId, note, logId) {
  const salt = newSalt();
  const r = await call("/api/notes", { method: "POST", body: { petId, note, salt }, cookie });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.hash, hashNote(salt, note));
  return logId
    ? send(account, "updateCareLog", [BigInt(logId), 3, r.json.data.hash])
    : send(account, "addCareLog", [BigInt(petId), 3, r.json.data.hash]);
}

test("audit fixes hold end to end against the live chain and API", async () => {
  const [adminCookie, vetCookie, ownerCookie, strangerCookie] = await Promise.all([admin, vet, owner, stranger].map(signIn));
  const EDITOR = await read("EDITOR_ROLE");
  if (!(await read("isAssigned", [1n, vet.address]))) await send(owner, "setEditor", [1n, vet.address, true]);

  const secret = `Diagnosed: secret condition, owner phone 0812 (${Date.now()})`;
  assert.equal((await call("/api/notes", { method: "POST", body: { petId: 1, note: secret, salt: newSalt() } })).status, 401);
  assert.equal((await call("/api/notes", { method: "POST", body: { petId: 1, note: secret, salt: newSalt() }, cookie: ownerCookie })).status, 403);
  assert.equal((await call("/api/notes", { method: "POST", body: { petId: 1, note: "x".repeat(281), salt: newSalt() }, cookie: vetCookie })).status, 400);

  const { receipt, tx } = await writeStamp(vetCookie, vet, 1, secret);
  const logId = Number(await read("logCount"));
  const plain = stringToHex("secret condition").slice(2);
  assert.ok(!tx.input.toLowerCase().includes(plain), "SC-03: note text never appears in the transaction");
  assert.ok(receipt.logs.every((l) => !l.data.toLowerCase().includes(plain)), "SC-03: nor in the event logs");

  let notes = (await call("/api/pets/1/notes", { cookie: ownerCookie })).json.data.notes;
  assert.equal(notes[logId].note, secret, "owner reads the note");
  assert.equal(hashNote(notes[logId].salt, notes[logId].note), (await read("getCareLog", [BigInt(logId)])).noteHash, "note matches its on-chain fingerprint");
  assert.equal((await call("/api/pets/1/notes", { cookie: strangerCookie })).status, 403, "SC-03: strangers can't read notes");
  assert.equal((await call("/api/pets/1/notes")).status, 401);

  await writeStamp(adminCookie, admin, 1, "admin change this", logId);
  const edited = await read("getCareLog", [BigInt(logId)]);
  assert.equal(edited.editor, vet.address);
  assert.equal(edited.updatedBy, admin.address, "SC-01: the admin edit is recorded on the stamp");
  notes = (await call("/api/pets/1/notes", { cookie: ownerCookie })).json.data.notes;
  assert.equal(notes[logId].note, "admin change this");

  await send(admin, "revokeRole", [EDITOR, vet.address]);
  await send(admin, "grantRole", [EDITOR, vet.address]);
  assert.equal(await read("isAssigned", [1n, vet.address]), false, "SC-02: re-granting the role doesn't revive the visa");
  assert.equal((await call("/api/notes", { method: "POST", body: { petId: 1, note: "back again", salt: newSalt() }, cookie: vetCookie })).status, 403);
  await send(owner, "setEditor", [1n, vet.address, true]);
  assert.equal(await read("isAssigned", [1n, vet.address]), true, "the owner can grant a fresh visa");

  await send(vet, "deleteCareLog", [BigInt(logId)]);
  const withdrawn = await read("getCareLog", [BigInt(logId)]);
  assert.equal(withdrawn.updatedBy, vet.address);
  assert.notEqual(withdrawn.updatedBy, zeroAddress);
  notes = (await call("/api/pets/1/notes", { cookie: ownerCookie })).json.data.notes;
  assert.equal(notes[logId], undefined, "SC-03: a withdrawn stamp's note is gone");
});
