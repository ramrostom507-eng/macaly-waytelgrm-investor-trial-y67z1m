/**
 * Shares a media URL (translated voice, voice note, photo, file) through the
 * native share sheet (Android/iOS) without any manual download.
 *
 * Order of attempts, all inside the user's tap:
 *   1. Share the real file (Web Share Level 2) so apps receive an audio file.
 *   2. If files cannot be shared, share the URL itself (when allowed).
 *   3. If there is no share sheet at all (desktop), copy the URL.
 */

const EXT_MIME: Record<string, string> = {
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
}

const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream'])

export type ShareResult = 'shared-file' | 'shared-link' | 'copied' | 'cancelled' | 'unsupported' | 'failed'

export interface ShareMediaOptions {
  url: string
  fileName: string
  title: string
  text?: string
  /** Declared MIME type; generic values such as application/octet-stream are ignored. */
  mimeType?: string
  /** Share the URL itself when the file cannot be attached. Only for public, long-lived links. */
  linkFallback?: boolean
  /** Give up fetching the file after this many ms so the tap's permission does not expire. */
  fetchTimeoutMs?: number
  maxBytes?: number
  /**
   * Audio is converted to MP3 before sharing because WhatsApp rejects WebM and
   * often WAV. Pass false to disable, or a function to replace the converter.
   * If conversion fails the original file is shared unchanged.
   */
  convertAudio?: ((blob: Blob) => Promise<Blob | null>) | false
  nav?: Navigator
  fetchImpl?: typeof fetch
}

function extOf(name: string): string {
  return (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase()
}

/** Real MIME type: stored types are often application/octet-stream, which the share sheet refuses. */
export function resolveMime(fileName: string, declared?: string, blobType?: string): string {
  const clean = (t?: string) => (t ?? '').split(';')[0].trim().toLowerCase()
  const d = clean(declared)
  if (!GENERIC.has(d)) return d
  const byExt = EXT_MIME[extOf(fileName)]
  if (byExt) return byExt
  const b = clean(blobType)
  return GENERIC.has(b) ? 'application/octet-stream' : b
}

const MIME_EXT: Record<string, string> = {
  'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/flac': 'flac', 'image/jpeg': 'jpg', 'image/png': 'png',
  'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf',
}

/** File name whose extension agrees with the MIME type (Android checks both). */
export function nameForMime(fileName: string, mime: string): string {
  const want = MIME_EXT[mime]
  if (!want) return fileName || 'attachment'
  const base = (fileName || 'attachment').replace(/\.[A-Za-z0-9]+$/, '')
  return `${base}.${want}`
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

async function fetchFile(opts: ShareMediaOptions): Promise<File | null> {
  const doFetch = opts.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.fetchTimeoutMs ?? 8000)
  try {
    const response = await doFetch(opts.url, { signal: controller.signal })
    if (!response.ok) return null
    const blob = await response.blob()
    if (blob.size === 0 || blob.size > (opts.maxBytes ?? 25 * 1024 * 1024)) return null
    let outBlob: Blob = blob
    let mime = resolveMime(opts.fileName, opts.mimeType, blob.type)
    if (mime.startsWith('audio/') && mime !== 'audio/mpeg' && opts.convertAudio !== false) {
      try {
        const convert = opts.convertAudio ?? (async (b: Blob) => (await import('./audio-convert')).audioBlobToMp3(b))
        const mp3 = await convert(blob)
        if (mp3 && mp3.size > 0) {
          outBlob = mp3
          mime = 'audio/mpeg'
        }
      } catch {
        // keep the original audio
      }
    }
    return new File([outBlob], nameForMime(opts.fileName, mime), { type: mime })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function shareMediaUrl(opts: ShareMediaOptions): Promise<ShareResult> {
  const nav = opts.nav ?? (typeof navigator === 'undefined' ? undefined : navigator)
  if (!nav) return 'unsupported'
  const hasShare = typeof nav.share === 'function'

  if (hasShare && typeof nav.canShare === 'function') {
    const file = await fetchFile(opts)
    if (file) {
      try {
        if (nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: opts.title, text: opts.text })
          return 'shared-file'
        }
      } catch (error) {
        if (isAbort(error)) return 'cancelled'
        // Any other failure (for example the tap permission expired): try the link next.
      }
    }
  }

  if (opts.linkFallback) {
    if (hasShare) {
      try {
        await nav.share({ title: opts.title, text: opts.text, url: opts.url })
        return 'shared-link'
      } catch (error) {
        if (isAbort(error)) return 'cancelled'
      }
    }
    try {
      await nav.clipboard.writeText(opts.text ? `${opts.text}\n${opts.url}` : opts.url)
      return 'copied'
    } catch {
      return 'unsupported'
    }
  }

  return hasShare ? 'failed' : 'unsupported'
}

/** User-facing message for a share outcome ('' when nothing needs saying). */
export function shareResultNotice(result: ShareResult, lang: string): string {
  const ar = lang === 'ar'
  if (result === 'copied') return ar ? 'لا توجد نافذة مشاركة في هذا الجهاز؛ تم نسخ الرابط.' : 'No share sheet on this device; the link was copied.'
  if (result === 'failed' || result === 'unsupported') return ar ? 'تعذرت المشاركة. حاول مرة أخرى.' : 'Sharing failed. Please try again.'
  return ''
}
