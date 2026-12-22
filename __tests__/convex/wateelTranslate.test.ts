import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isWateelTranslateEnabled,
  translateWithWateel,
} from "../../convex/wateelTranslate"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Wateel Translate server adapter", () => {
  it("is disabled unless explicitly enabled on the server", () => {
    vi.stubEnv("WATEEL_TRANSLATE_ENABLED", "")
    expect(isWateelTranslateEnabled()).toBe(false)
    vi.stubEnv("WATEEL_TRANSLATE_ENABLED", "true")
    expect(isWateelTranslateEnabled()).toBe(true)
  })

  it("requires a configured server endpoint and API key", async () => {
    vi.stubEnv("WATEEL_TRANSLATE_API_URL", "")
    vi.stubEnv("WATEEL_TRANSLATE_API_KEY", "")
    await expect(
      translateWithWateel({
        text: "Hello",
        targetLanguage: "ar",
        idempotencyKey: "test-request:ar",
      }),
    ).rejects.toThrow("WATEEL_TRANSLATE_MISSING_WATEEL_TRANSLATE_API_URL")
  })

  it("sends a scoped bearer request and parses a successful translation", async () => {
    vi.stubEnv("WATEEL_TRANSLATE_API_URL", "https://translate.example.test")
    vi.stubEnv("WATEEL_TRANSLATE_API_KEY", "test-secret")
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "completed",
          translatedText: "مرحبا",
          detectedSourceLanguage: "en",
          provider: "deepl",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )
    vi.stubGlobal("fetch", fetchMock)

    const result = await translateWithWateel({
      text: "Hello",
      sourceLanguage: "en",
      targetLanguage: "ar",
      idempotencyKey: "stable-test-request:ar",
    })

    expect(result).toEqual({
      translatedText: "مرحبا",
      detectedSourceLanguage: "en",
      provider: "deepl",
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://translate.example.test/v1/translations/text")
    expect(new Headers(options.headers).get("authorization")).toBe("Bearer test-secret")
    expect(new Headers(options.headers).get("idempotency-key")).toBe("stable-test-request:ar")
    expect(JSON.parse(String(options.body))).toEqual({
      text: "Hello",
      sourceLanguage: "en",
      targetLanguage: "ar",
    })
  })

  it("rejects non-HTTPS public endpoints", async () => {
    vi.stubEnv("WATEEL_TRANSLATE_API_URL", "http://translate.example.test")
    vi.stubEnv("WATEEL_TRANSLATE_API_KEY", "test-secret")
    await expect(
      translateWithWateel({
        text: "Hello",
        targetLanguage: "ar",
        idempotencyKey: "test-request:ar",
      }),
    ).rejects.toThrow("WATEEL_TRANSLATE_HTTPS_REQUIRED")
  })
})
