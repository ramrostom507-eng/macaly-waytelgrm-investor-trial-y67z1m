// SMS provider adapters. The app talks only to `sendSms`; adding or replacing
// a provider means adding one adapter here and listing its name in the admin
// routing settings — nothing else changes.
//
// Secrets are read from server env and never logged or returned.
// IMPORTANT: the named adapters follow the providers' public HTTP docs but have
// NOT been tested against live accounts; test each one with a real number
// before relying on it. "http" is a generic gateway adapter.
export type SmsResult = { ok: boolean; errorCode?: string; messageId?: string }

const env = (n: string) => process.env[n]?.trim() ?? ""

export const KNOWN_PROVIDERS = ["infobip", "vonage", "http", "test"] as const

export function providerConfigured(name: string): boolean {
  switch (name) {
    case "infobip": return !!(env("SMS_INFOBIP_BASE_URL") && env("SMS_INFOBIP_API_KEY") && env("SMS_SENDER"))
    case "vonage": return !!(env("SMS_VONAGE_API_KEY") && env("SMS_VONAGE_API_SECRET") && env("SMS_SENDER"))
    case "http": return !!(env("SMS_HTTP_URL") && env("SMS_HTTP_AUTH"))
    case "test": return env("SMS_TEST_MODE") === "true"
    default: return false
  }
}

const httpCode = (status: number) => `HTTP_${status}`

export async function sendSms(provider: string, to: string, text: string): Promise<SmsResult> {
  if (!providerConfigured(provider)) return { ok: false, errorCode: "PROVIDER_NOT_CONFIGURED" }
  try {
    if (provider === "test") return { ok: true, messageId: "test" } // only when SMS_TEST_MODE=true

    if (provider === "infobip") {
      const res = await fetch(`${env("SMS_INFOBIP_BASE_URL").replace(/\/$/, "")}/sms/2/text/advanced`, {
        method: "POST",
        headers: { Authorization: `App ${env("SMS_INFOBIP_API_KEY")}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ messages: [{ from: env("SMS_SENDER"), destinations: [{ to: to.replace(/^\+/, "") }], text }] }),
      })
      if (!res.ok) return { ok: false, errorCode: httpCode(res.status) }
      const data: any = await res.json().catch(() => ({}))
      return { ok: true, messageId: data?.messages?.[0]?.messageId }
    }

    if (provider === "vonage") {
      const res = await fetch("https://rest.nexmo.com/sms/json", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          api_key: env("SMS_VONAGE_API_KEY"), api_secret: env("SMS_VONAGE_API_SECRET"),
          from: env("SMS_SENDER"), to: to.replace(/^\+/, ""), text,
        }).toString(),
      })
      if (!res.ok) return { ok: false, errorCode: httpCode(res.status) }
      const data: any = await res.json().catch(() => ({}))
      const m = data?.messages?.[0]
      return m?.status === "0" ? { ok: true, messageId: m["message-id"] } : { ok: false, errorCode: `VONAGE_${m?.status ?? "UNKNOWN"}` }
    }

    // generic gateway: POST {to, text, from} with `Authorization: <SMS_HTTP_AUTH>`
    const res = await fetch(env("SMS_HTTP_URL"), {
      method: "POST",
      headers: { Authorization: env("SMS_HTTP_AUTH"), "Content-Type": "application/json" },
      body: JSON.stringify({ to, text, from: env("SMS_SENDER") || undefined }),
    })
    return res.ok ? { ok: true } : { ok: false, errorCode: httpCode(res.status) }
  } catch {
    return { ok: false, errorCode: "NETWORK" }
  }
}

// Dial-code → ISO country (longest prefix wins). Used for routing and budgets.
const DIAL: Record<string, string> = {
  "1": "US", "7": "RU", "20": "EG", "27": "ZA", "30": "GR", "31": "NL", "32": "BE", "33": "FR", "34": "ES",
  "39": "IT", "41": "CH", "43": "AT", "44": "GB", "46": "SE", "47": "NO", "48": "PL", "49": "DE", "52": "MX",
  "54": "AR", "55": "BR", "56": "CL", "57": "CO", "60": "MY", "61": "AU", "62": "ID", "63": "PH", "64": "NZ",
  "65": "SG", "66": "TH", "81": "JP", "82": "KR", "84": "VN", "86": "CN", "90": "TR", "91": "IN", "92": "PK",
  "93": "AF", "94": "LK", "98": "IR", "212": "MA", "213": "DZ", "216": "TN", "218": "LY", "234": "NG",
  "249": "SD", "251": "ET", "254": "KE", "255": "TZ", "256": "UG", "351": "PT", "353": "IE", "358": "FI",
  "380": "UA", "962": "JO", "961": "LB", "963": "SY", "964": "IQ", "965": "KW", "966": "SA", "967": "YE",
  "968": "OM", "970": "PS", "971": "AE", "972": "IL", "973": "BH", "974": "QA", "212 ": "MA",
}

export function countryOf(phone: string): string {
  const d = phone.replace(/^\+/, "")
  for (const n of [3, 2, 1]) {
    const c = DIAL[d.slice(0, n)]
    if (c) return c
  }
  return "ZZ"
}
