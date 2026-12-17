import { bytesToHex, concat, keccak256, stringToHex } from "viem";

export const MAX_NOTE = 280;
const SALT_RE = /^0x[0-9a-f]{64}$/i;

export const isSalt = (value) => typeof value === "string" && SALT_RE.test(value);

export function cleanNote(value) {
  if (typeof value !== "string") return null;
  const note = value.trim();
  return note.length > 0 && note.length <= MAX_NOTE ? note : null;
}

export function newSalt() {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

export function hashNote(salt, note) {
  return keccak256(concat([salt, stringToHex(note)]));
}

export const sameHash = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
