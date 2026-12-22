// Pure helpers (no registered Convex functions in this file).

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** Cryptographically random numeric code (rejection sampling, no modulo bias). */
export function randomCode(length = 8): string {
  let out = ""
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2)
    crypto.getRandomValues(bytes)
    for (const b of bytes) {
      if (b < 250 && out.length < length) out += String(b % 10)
    }
  }
  return out
}

/** Returns a lower-cased valid email, or "" when invalid. */
export function normalizeEmail(raw: string): string {
  const e = String(raw ?? "").trim().toLowerCase()
  if (e.length > 254) return ""
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ""
}

/** Hash of a one-time code, bound to user + email (+ optional server pepper). */
export async function hashCode(
  userId: string,
  email: string,
  code: string,
): Promise<string> {
  const pepper = process.env.OTP_PEPPER ?? ""
  return sha256Hex(`v1|${pepper}|${userId}|${email}|${code}`)
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
