/**
 * Server-only adapter for the independent Wateel Translate API.
 *
 * Enable only after the Wateel Translate service is deployed, its provider and
 * identity/quota store are configured, and a scoped translations:write API key
 * is provisioned. Never import this module from browser code.
 */
export type WateelTranslationInput = {
  text: string
  sourceLanguage?: string
  targetLanguage: string
  idempotencyKey: string
}

export type WateelTranslationResult = {
  translatedText: string
  detectedSourceLanguage?: string
  provider: string
}

const API_PATH = "/v1/translations/text"
const MAX_TEXT_LENGTH = 10_000

function requiredServerEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`WATEEL_TRANSLATE_MISSING_${name}`)
  return value
}

function translationEndpoint(): string {
  const raw = requiredServerEnv("WATEEL_TRANSLATE_API_URL")
  const base = new URL(raw)
  if (base.protocol !== "https:" && base.hostname !== "localhost" && base.hostname !== "127.0.0.1") {
    throw new Error("WATEEL_TRANSLATE_HTTPS_REQUIRED")
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new Error("WATEEL_TRANSLATE_INVALID_BASE_URL")
  }
  return base.pathname.replace(/\/$/, "").endsWith(API_PATH)
    ? base.toString()
    : new URL(API_PATH, base.toString().replace(/\/$/, "") + "/").toString()
}

/** True only when an operator explicitly enables the integration server-side. */
export function isWateelTranslateEnabled(): boolean {
  return process.env.WATEEL_TRANSLATE_ENABLED?.trim().toLowerCase() === "true"
}

/**
 * Calls the documented Wateel Translate text endpoint. The bearer key is
 * server-side only and must be a scoped Wateel Translate API key.
 */
export async function translateWithWateel(
  input: WateelTranslationInput,
): Promise<WateelTranslationResult> {
  if (!input.text.trim() || input.text.length > MAX_TEXT_LENGTH) {
    throw new Error("WATEEL_TRANSLATE_INVALID_TEXT")
  }
  if (!/^[a-zA-Z0-9-]{2,20}$/.test(input.targetLanguage)) {
    throw new Error("WATEEL_TRANSLATE_INVALID_TARGET_LANGUAGE")
  }

  const endpoint = translationEndpoint()
  const apiKey = requiredServerEnv("WATEEL_TRANSLATE_API_KEY")
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": input.idempotencyKey.slice(0, 255),
    },
    body: JSON.stringify({
      text: input.text,
      ...(input.sourceLanguage ? { sourceLanguage: input.sourceLanguage } : {}),
      targetLanguage: input.targetLanguage,
    }),
  })

  if (!response.ok) {
    // Do not include provider response bodies or credentials in logs/errors.
    throw new Error(`WATEEL_TRANSLATE_HTTP_${response.status}`)
  }

  const payload: unknown = await response.json()
  if (!payload || typeof payload !== "object") {
    throw new Error("WATEEL_TRANSLATE_INVALID_RESPONSE")
  }
  const result = payload as Record<string, unknown>
  if (
    result.status !== "completed" ||
    typeof result.translatedText !== "string" ||
    !result.translatedText.trim()
  ) {
    throw new Error("WATEEL_TRANSLATE_INCOMPLETE_RESPONSE")
  }

  return {
    translatedText: result.translatedText.trim().slice(0, 8000),
    ...(typeof result.detectedSourceLanguage === "string"
      ? { detectedSourceLanguage: result.detectedSourceLanguage }
      : {}),
    provider: typeof result.provider === "string" ? result.provider : "wateel-translate",
  }
}
