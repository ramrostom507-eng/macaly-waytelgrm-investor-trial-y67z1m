// TOTP (RFC 6238, SHA-1, 6 digits, 30 s) + secret encryption helpers.
// Plain helpers only (no registered Convex functions in this file).
import { sha256Hex } from "./cryptoUtil"

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
export const STEP_MS = 30_000

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ""
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "").toUpperCase()
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = B32.indexOf(ch)
    if (idx < 0) throw new Error("bad base32")
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

function bytesToB64(b: Uint8Array): string {
  let s = ""
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}
function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n)
  crypto.getRandomValues(b)
  return b
}
export function randomHex(n: number): string {
  return Array.from(randomBytes(n), (x) => x.toString(16).padStart(2, "0")).join("")
}

async function hmacSha1(key: Uint8Array, msg: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    "raw", key as BufferSource, { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
  )
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, msg as BufferSource))
}

export async function hotp(secret: Uint8Array, counter: number): Promise<string> {
  const buf = new ArrayBuffer(8)
  const dv = new DataView(buf)
  dv.setUint32(0, Math.floor(counter / 2 ** 32))
  dv.setUint32(4, counter >>> 0)
  const h = await hmacSha1(secret, new Uint8Array(buf))
  const off = h[h.length - 1] & 0x0f
  const bin =
    ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
  return String(bin % 1_000_000).padStart(6, "0")
}

export function stepAt(nowMs: number): number {
  return Math.floor(nowMs / STEP_MS)
}

export async function totpAt(secret: Uint8Array, nowMs: number): Promise<string> {
  return hotp(secret, stepAt(nowMs))
}

/**
 * Returns the matched time-step (window ±1) or null. A step that is not
 * strictly greater than `lastUsedStep` is rejected, so a code can never be
 * replayed.
 */
export async function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs: number,
  lastUsedStep: number,
): Promise<number | null> {
  const c = String(code ?? "").replace(/\s+/g, "")
  if (!/^\d{6}$/.test(c)) return null
  const cur = stepAt(nowMs)
  let matched: number | null = null
  for (const s of [cur - 1, cur, cur + 1]) {
    if (s <= lastUsedStep) continue
    const expected = await hotp(secret, s)
    // constant-time-ish compare
    let diff = 0
    for (let i = 0; i < 6; i++) diff |= expected.charCodeAt(i) ^ c.charCodeAt(i)
    if (diff === 0) matched = s
  }
  return matched
}

// ── secret encryption (AES-GCM; key lives only in server env TOTP_ENC_KEY) ──

async function encKey(): Promise<CryptoKey> {
  const raw = process.env.TOTP_ENC_KEY
  if (!raw) throw new Error("TOTP_ENC_KEY_MISSING")
  const bytes = b64ToBytes(raw)
  if (bytes.length !== 32) throw new Error("TOTP_ENC_KEY_INVALID")
  return crypto.subtle.importKey("raw", bytes as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"])
}

export function encryptionConfigured(): boolean {
  try {
    const raw = process.env.TOTP_ENC_KEY
    return !!raw && b64ToBytes(raw).length === 32
  } catch {
    return false
  }
}

export async function encryptSecret(plain: Uint8Array): Promise<{ ct: string; iv: string }> {
  const iv = randomBytes(12)
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await encKey(), plain as BufferSource),
  )
  return { ct: bytesToB64(ct), iv: bytesToB64(iv) }
}

export async function decryptSecret(ct: string, iv: string): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(iv) as BufferSource },
    await encKey(),
    b64ToBytes(ct) as BufferSource,
  )
  return new Uint8Array(plain)
}

// ── recovery codes (stored hashed) ──

export function newRecoveryCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
  const bytes = randomBytes(10)
  let s = ""
  for (const b of bytes) s += alphabet[b % alphabet.length]
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

export async function hashRecoveryCode(userId: string, code: string): Promise<string> {
  const norm = code.trim().toLowerCase()
  return sha256Hex(`rc1|${process.env.OTP_PEPPER ?? ""}|${userId}|${norm}`)
}

export async function hashSessionToken(token: string): Promise<string> {
  return sha256Hex(`adm1|${token}`)
}
