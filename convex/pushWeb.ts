// Web Push (RFC 8030) with message encryption (RFC 8291, aes128gcm / RFC 8188)
// and VAPID authentication (RFC 8292). Plain helpers; uses only WebCrypto.
//
// VAPID keys come from server env (never from code):
//   VAPID_PUBLIC_KEY   uncompressed P-256 public key, base64url (65 bytes)
//   VAPID_PRIVATE_KEY  the private scalar d, base64url (32 bytes)
//   VAPID_SUBJECT      "mailto:you@example.com" or an https URL
export type WebSub = { endpoint: string; p256dh: string; auth: string }
export type WebSendResult = { ok: boolean; status?: number; errorCode?: string }

const enc = new TextEncoder()

export function b64uToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
export function bytesToB64u(b: Uint8Array): string {
  let s = ""
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
const concat = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0))
  let o = 0
  for (const x of a) { out.set(x, o); o += x.length }
  return out
}
const buf = (u: Uint8Array) => u as unknown as BufferSource

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", buf(ikm), "HKDF", false, ["deriveBits"])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: buf(salt), info: buf(info) }, key, bytes * 8))
}

/** RFC 8291 §3: encrypt `plaintext` for one subscription. Returns the request body. */
export async function encryptPayload(sub: { p256dh: string; auth: string }, plaintext: Uint8Array): Promise<Uint8Array> {
  const uaPublic = b64uToBytes(sub.p256dh)
  const authSecret = b64uToBytes(sub.auth)
  const asKeys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey))
  const uaKey = await crypto.subtle.importKey("raw", buf(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256))

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic)
  const ikm = await hkdf(ecdh, authSecret, keyInfo, 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16)
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12)

  const padded = concat(plaintext, new Uint8Array([2])) // 0x02 = last record
  const aes = await crypto.subtle.importKey("raw", buf(cek), "AES-GCM", false, ["encrypt"])
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(nonce) }, aes, buf(padded)))

  const rs = new Uint8Array(4)
  new DataView(rs.buffer).setUint32(0, 4096)
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct)
}

async function vapidKey(): Promise<CryptoKey> {
  const pub = b64uToBytes(process.env.VAPID_PUBLIC_KEY ?? "")
  const d = process.env.VAPID_PRIVATE_KEY ?? ""
  if (pub.length !== 65 || !d) throw new Error("VAPID_NOT_CONFIGURED")
  const jwk = { kty: "EC", crv: "P-256", x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), d, ext: true }
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
}

export function vapidConfigured(): boolean {
  try {
    return b64uToBytes(process.env.VAPID_PUBLIC_KEY ?? "").length === 65 &&
      b64uToBytes(process.env.VAPID_PRIVATE_KEY ?? "").length === 32 &&
      !!process.env.VAPID_SUBJECT
  } catch {
    return false
  }
}

/** Checks the actual key pair without returning or logging either key. */
export async function vapidCredentialsValid(): Promise<boolean> {
  try {
    if (!vapidConfigured()) return false
    const pub = b64uToBytes(process.env.VAPID_PUBLIC_KEY!)
    const d = process.env.VAPID_PRIVATE_KEY!
    const jwk = { kty: "EC", crv: "P-256", x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), d, ext: true }
    const privateKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
    const publicKey = await crypto.subtle.importKey("raw", buf(pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
    const challenge = enc.encode("WAYTELGRM-VAPID-CHECK")
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, challenge)
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, signature, challenge)
  } catch {
    return false
  }
}

/** RFC 8292: signed JWT for the push service origin. */
export async function vapidAuthorization(endpoint: string, now = Date.now()): Promise<string> {
  const aud = new URL(endpoint).origin
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })))
  const claims = bytesToB64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT })))
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidKey(), enc.encode(`${header}.${claims}`)))
  return `vapid t=${header}.${claims}.${bytesToB64u(sig)}, k=${process.env.VAPID_PUBLIC_KEY}`
}

// Only real push services may be contacted (blocks server-side request forgery
// through a forged "subscription endpoint").
const PUSH_HOSTS = [
  /(^|\.)fcm\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
]
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    if (u.protocol !== "https:" || u.port) return false
    return PUSH_HOSTS.some((re) => re.test(u.hostname))
  } catch {
    return false
  }
}

export async function sendWebPush(
  sub: WebSub,
  payload: unknown,
  opts: { ttl: number; urgency: "very-low" | "low" | "normal" | "high"; topic?: string },
): Promise<WebSendResult> {
  if (!isAllowedPushEndpoint(sub.endpoint)) return { ok: false, errorCode: "ENDPOINT_NOT_ALLOWED" }
  let authorization: string
  try {
    authorization = await vapidAuthorization(sub.endpoint)
  } catch {
    return { ok: false, errorCode: vapidConfigured() ? "VAPID_KEY_INVALID" : "VAPID_NOT_CONFIGURED" }
  }
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)))
    const headers: Record<string, string> = {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(opts.ttl),
      Urgency: opts.urgency,
    }
    if (opts.topic) headers.Topic = opts.topic
    const res = await fetch(sub.endpoint, { method: "POST", headers, body: buf(body) as unknown as BodyInit, redirect: "error" })
    if (res.status === 201 || res.status === 200 || res.status === 202) return { ok: true, status: res.status }
    return { ok: false, status: res.status, errorCode: `HTTP_${res.status}` }
  } catch (e) {
    return { ok: false, errorCode: e instanceof Error && e.message === "VAPID_NOT_CONFIGURED" ? "VAPID_NOT_CONFIGURED" : "NETWORK" }
  }
}
