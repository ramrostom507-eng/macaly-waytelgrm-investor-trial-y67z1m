// Firebase Cloud Messaging (HTTP v1) for Android AND iOS.
// iOS uses FCM too: you upload your Apple APNs key in the Firebase console, so
// no APNs key and no HTTP/2 client are needed in this codebase.
//
// Secret (server env, never in Git): FCM_SERVICE_ACCOUNT_JSON — the whole
// service-account JSON from Firebase (Project settings → Service accounts).
// Plain helpers only (no registered Convex functions).
import { b64uToBytes, bytesToB64u } from "./pushWeb"

export type FcmResult = { ok: boolean; status?: number; errorCode?: string; gone?: boolean }
type Account = { client_email: string; private_key: string; project_id: string; token_uri?: string }

const enc = new TextEncoder()
let cached: { token: string; exp: number; key: string } | null = null

function account(): Account | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON
  if (!raw) return null
  try {
    const a = JSON.parse(raw)
    const validProjectId = typeof a.project_id === "string" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(a.project_id)
    return typeof a.client_email === "string" && typeof a.private_key === "string" && validProjectId ? a : null
  } catch {
    return null
  }
}
export const fcmConfigured = () => account() !== null
/** For tests: forget the cached OAuth token. */
export const resetFcmTokenCache = () => { cached = null }

function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----BEGIN [A-Z ]+-----/, "").replace(/-----END [A-Z ]+-----/, "").replace(/\s+/g, "")
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function accessToken(a: Account, now = Date.now()): Promise<string> {
  if (cached && cached.key === a.client_email && cached.exp - 60_000 > now) return cached.token
  const iat = Math.floor(now / 1000)
  const header = bytesToB64u(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })))
  // Never trust token_uri from a supplied service-account JSON: it would turn
  // the server-side OAuth exchange into an SSRF primitive.
  const tokenUri = "https://oauth2.googleapis.com/token"
  const claims = bytesToB64u(enc.encode(JSON.stringify({
    iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: tokenUri, iat, exp: iat + 3600,
  })))
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToDer(a.private_key) as unknown as BufferSource,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  )
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${header}.${claims}`)))
  const res = await fetch(tokenUri, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${bytesToB64u(sig)}`,
    }).toString(),
  })
  if (!res.ok) throw new Error(`FCM_AUTH_${res.status}`)
  const data: any = await res.json()
  if (!data.access_token) throw new Error("FCM_AUTH_EMPTY")
  cached = { token: data.access_token, exp: now + (Number(data.expires_in) || 3600) * 1000, key: a.client_email }
  return data.access_token
}

export type NativePayload = {
  kind: "message" | "call" | "test"
  title: string
  body: string
  conversationId?: string
  messageId?: string
  callId?: string
  tag: string
  ttlSeconds: number
  high: boolean
}

export async function sendFcm(token: string, p: NativePayload): Promise<FcmResult> {
  const a = account()
  if (!a) return { ok: false, errorCode: "FCM_NOT_CONFIGURED" }
  try {
    const bearer = await accessToken(a)
    const data: Record<string, string> = { kind: p.kind, tag: p.tag }
    if (p.conversationId) data.conversationId = p.conversationId
    if (p.messageId) data.messageId = p.messageId
    if (p.callId) data.callId = p.callId
    const message: Record<string, unknown> = {
      token,
      data: { ...data, title: p.title, body: p.body },
      android: {
        priority: p.high ? "HIGH" : "NORMAL",
        ttl: `${p.ttlSeconds}s`,
        collapse_key: p.tag,
        notification: { title: p.title, body: p.body, tag: p.tag, channel_id: p.kind === "call" ? "calls" : "messages" },
      },
      apns: {
        headers: {
          "apns-priority": p.high ? "10" : "5",
          "apns-collapse-id": p.tag.slice(0, 64),
          "apns-expiration": String(Math.floor(Date.now() / 1000) + p.ttlSeconds),
        },
        payload: { aps: { alert: { title: p.title, body: p.body }, sound: "default", "thread-id": p.conversationId ?? p.tag } },
      },
    }
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    })
    if (res.ok) return { ok: true, status: res.status }
    const err: any = await res.json().catch(() => ({}))
    const status = String(err?.error?.status ?? "")
    const fcmCode = String(err?.error?.details?.find?.((d: any) => d?.errorCode)?.errorCode ?? "")
    if (res.status === 404 || fcmCode === "UNREGISTERED" || status === "NOT_FOUND") return { ok: false, status: res.status, errorCode: "UNREGISTERED", gone: true }
    if (res.status === 400 && (status === "INVALID_ARGUMENT" || fcmCode === "INVALID_ARGUMENT")) return { ok: false, status: res.status, errorCode: "INVALID_TOKEN", gone: true }
    if (res.status === 401 || res.status === 403) { cached = null; return { ok: false, status: res.status, errorCode: `FCM_AUTH_${res.status}` } }
    return { ok: false, status: res.status, errorCode: `HTTP_${res.status}` }
  } catch (e) {
    const m = e instanceof Error ? e.message : ""
    return { ok: false, errorCode: m.startsWith("FCM_AUTH_") ? m : "NETWORK" }
  }
}

export { b64uToBytes }
