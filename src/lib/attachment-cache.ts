// Chat attachments are served through short-lived signed URLs, so the browser
// cannot cache them by URL: every time a chat was opened the image was fetched
// again. This module keeps each image/voice file once per device instead:
//   1. in memory for the current session (instant when re-opening a chat),
//   2. in the browser's Cache Storage under a stable key (survives reloads).
// Messages never change, so the message id is a safe cache key.

const CACHE_NAME = 'wateelgram-attachments-v1'

type Entry = { url: string; until: number }
type Signed = { url: string; expiresAt: unknown }

const memory = new Map<string, Entry>()
const inflight = new Map<string, Promise<string | null>>()

function cacheKey(messageId: string): string {
  return new URL(`/__attachments/${messageId}`, window.location.origin).toString()
}

function expiryOf(value: unknown): number {
  const parsed =
    typeof value === 'number' ? value : Date.parse(String(value ?? ''))
  // Unknown expiry: assume a short life, minus a safety margin.
  return Number.isFinite(parsed) ? parsed - 60_000 : Date.now() + 120_000
}

/** A URL that is already known and still valid, so the UI can render at once. */
export function peekAttachment(messageId: string): string | null {
  const hit = memory.get(messageId)
  if (hit && hit.until > Date.now()) return hit.url
  return null
}

/**
 * Resolves a displayable URL for a message attachment.
 * `persist` stores the bytes on this device (use it for images and voice
 * messages, not for large files that are only downloaded on request).
 */
export async function loadAttachment(
  messageId: string,
  fetchSigned: () => Promise<Signed | null>,
  persist: boolean,
): Promise<string | null> {
  const known = peekAttachment(messageId)
  if (known) return known
  const running = inflight.get(messageId)
  if (running) return running

  const job = (async (): Promise<string | null> => {
    try {
      let cache: Cache | null = null
      if (persist && typeof caches !== 'undefined') {
        try {
          cache = await caches.open(CACHE_NAME)
        } catch {
          cache = null
        }
      }

      if (cache) {
        try {
          const hit = await cache.match(cacheKey(messageId))
          if (hit) {
            const url = URL.createObjectURL(await hit.blob())
            memory.set(messageId, { url, until: Infinity })
            return url
          }
        } catch {
          /* fall through to the network */
        }
      }

      const signed = await fetchSigned()
      if (!signed) return null

      if (persist) {
        try {
          const res = await fetch(signed.url)
          if (res.ok) {
            if (cache) {
              try {
                await cache.put(cacheKey(messageId), res.clone())
              } catch {
                /* storage full or unavailable: still show it this session */
              }
            }
            const url = URL.createObjectURL(await res.blob())
            memory.set(messageId, { url, until: Infinity })
            return url
          }
        } catch {
          /* e.g. blocked by CORS: fall back to showing the signed URL */
        }
      }

      memory.set(messageId, { url: signed.url, until: expiryOf(signed.expiresAt) })
      return signed.url
    } catch {
      return null
    } finally {
      inflight.delete(messageId)
    }
  })()

  inflight.set(messageId, job)
  return job
}

/** Called on sign-out so private attachments do not stay on a shared device. */
export async function clearAttachmentCache(): Promise<void> {
  for (const entry of memory.values()) {
    if (entry.until === Infinity) URL.revokeObjectURL(entry.url)
  }
  memory.clear()
  try {
    if (typeof caches !== 'undefined') await caches.delete(CACHE_NAME)
  } catch {
    /* nothing to clear */
  }
}
