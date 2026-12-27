import { schnorr } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { bech32 } from "@scure/base";

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;

/**
 * Independent cryptographic verifier for Nostr keys, NIP-19 entities, NIP-01 events, and NIP-44 envelopes.
 * Does NOT import NAI internals or trust NAI text messages.
 */
export function isHex64(value) {
  return typeof value === "string" && HEX64_RE.test(value);
}

export function derivePubkeyHex(privHex) {
  if (!isHex64(privHex)) return null;
  try {
    return bytesToHex(schnorr.getPublicKey(privHex));
  } catch {
    return null;
  }
}

export function decodeBech32Entity(str) {
  if (typeof str !== "string" || !str.includes("1")) {
    return { valid: false, error: "not a bech32 string" };
  }
  try {
    const decoded = bech32.decode(str, 1500);
    const bytes = new Uint8Array(bech32.fromWords(decoded.words));
    const hrp = decoded.prefix;
    if (hrp === "npub" || hrp === "nsec" || hrp === "note") {
      if (bytes.length !== 32) {
        return { valid: false, error: `${hrp} payload must be 32 bytes, got ${bytes.length}` };
      }
      return { valid: true, hrp, hex: bytesToHex(bytes), bytes };
    }
    if (hrp === "nprofile" || hrp === "nevent") {
      const tlv = parseTlv(bytes);
      if (!tlv.valid) return tlv;
      const special = tlv.entries.find((e) => e.type === 0);
      if (!special || special.value.length !== 32) {
        return { valid: false, error: `${hrp} missing 32-byte TLV type 0` };
      }
      const relays = tlv.entries
        .filter((e) => e.type === 1)
        .map((e) => Buffer.from(e.value).toString("utf8"));
      return {
        valid: true,
        hrp,
        hex: bytesToHex(special.value),
        relays,
        entries: tlv.entries,
      };
    }
    return { valid: true, hrp, hex: bytesToHex(bytes), bytes };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function parseTlv(bytes) {
  const entries = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) {
      return { valid: false, error: "truncated TLV header" };
    }
    const type = bytes[offset];
    const len = bytes[offset + 1];
    offset += 2;
    if (offset + len > bytes.length) {
      return { valid: false, error: "truncated TLV value" };
    }
    entries.push({ type, value: bytes.slice(offset, offset + len) });
    offset += len;
  }
  return { valid: true, entries };
}

export function verifyKeypair({ pubHex, privHex, npub, nsec }) {
  const errors = [];
  if (!isHex64(pubHex)) errors.push("invalid pubHex");
  if (!isHex64(privHex)) errors.push("invalid privHex");
  if (errors.length === 0) {
    const derived = derivePubkeyHex(privHex);
    if (derived !== pubHex) {
      errors.push("derived secp256k1 pubkey does not match pubHex");
    }
  }
  const dPub = decodeBech32Entity(npub);
  if (!dPub.valid || dPub.hrp !== "npub" || dPub.hex !== pubHex) {
    errors.push(`invalid npub (${dPub.error || `hrp=${dPub.hrp}`})`);
  }
  const dSec = decodeBech32Entity(nsec);
  if (!dSec.valid || dSec.hrp !== "nsec" || dSec.hex !== privHex) {
    errors.push(`invalid nsec (${dSec.error || `hrp=${dSec.hrp}`})`);
  }
  return { valid: errors.length === 0, errors };
}

export function computeEventId(ev) {
  const serialized = JSON.stringify([
    0,
    ev.pubkey,
    ev.created_at,
    ev.kind,
    ev.tags,
    ev.content,
  ]);
  return bytesToHex(sha256(new TextEncoder().encode(serialized)));
}

export function verifySignedEvent(ev) {
  const errors = [];
  if (!ev || typeof ev !== "object") {
    return { valid: false, errors: ["event is not an object"] };
  }
  if (!isHex64(ev.id)) errors.push("invalid event id hex");
  if (!isHex64(ev.pubkey)) errors.push("invalid event pubkey hex");
  if (typeof ev.created_at !== "number" || !Number.isInteger(ev.created_at) || ev.created_at < 0) {
    errors.push("invalid created_at");
  }
  if (typeof ev.kind !== "number" || !Number.isInteger(ev.kind) || ev.kind < 0) {
    errors.push("invalid kind");
  }
  if (!Array.isArray(ev.tags) || !ev.tags.every((t) => Array.isArray(t) && t.every((v) => typeof v === "string"))) {
    errors.push("invalid tags");
  }
  if (typeof ev.content !== "string") {
    errors.push("invalid content");
  }
  if (typeof ev.sig !== "string" || !HEX128_RE.test(ev.sig)) {
    errors.push("invalid sig hex");
  }
  if (errors.length > 0) return { valid: false, errors };

  const expectedId = computeEventId(ev);
  if (ev.id !== expectedId) {
    errors.push(`event id mismatch (expected ${expectedId}, got ${ev.id})`);
  }

  let sigOk = false;
  try {
    sigOk = schnorr.verify(ev.sig, ev.id, ev.pubkey);
  } catch {
    sigOk = false;
  }
  if (!sigOk) {
    errors.push("BIP-340 Schnorr signature verification failed");
  }
  return { valid: errors.length === 0, errors };
}

export function verifyNip44PayloadFormat(ciphertext) {
  if (typeof ciphertext !== "string" || ciphertext.length === 0) {
    return { valid: false, error: "empty ciphertext" };
  }
  if (ciphertext.startsWith("#")) {
    return { valid: false, error: "unsupported NIP-44 version prefix" };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ciphertext)) {
    return { valid: false, error: "ciphertext is not valid base64" };
  }
  const bytes = Buffer.from(ciphertext, "base64");
  // NIP-44 v2: 1 byte version (0x02) + 32 bytes nonce + >=34 bytes padded payload + 32 bytes HMAC = >=99 bytes
  if (bytes.length < 99) {
    return { valid: false, error: `ciphertext too short (${bytes.length} bytes)` };
  }
  if (bytes[0] !== 2) {
    return { valid: false, error: `expected NIP-44 version byte 2, got ${bytes[0]}` };
  }
  return { valid: true, version: bytes[0], byteLength: bytes.length };
}

/**
 * Helper to create a valid signed NIP-01 event independently (used for calibration fixtures).
 */
export function signEventIndependent(privHex, { kind, content, tags = [], created_at = 1735000000 }) {
  const pubkey = derivePubkeyHex(privHex);
  const unsigned = { pubkey, created_at, kind, tags, content };
  const id = computeEventId(unsigned);
  const sig = bytesToHex(schnorr.sign(id, privHex));
  return { ...unsigned, id, sig };
}
