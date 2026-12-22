/**
 * Converts any audio the browser can decode (WebM/Opus voice notes, WAV
 * translated speech, M4A, OGG...) to MP3, the one format WhatsApp, Telegram and
 * every Android player accept when a file arrives from the share sheet.
 * WhatsApp refuses WebM and often WAV with "could not send file".
 */

/** Mono 16-bit MP3 from float samples in [-1, 1]. Pure function: no browser APIs. */
export async function encodeMp3(samples: Float32Array, sampleRate: number, kbps = 64): Promise<Uint8Array<ArrayBuffer>> {
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const encoder = new Mp3Encoder(1, sampleRate, kbps)
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  const chunks: Uint8Array[] = []
  const block = 1152 * 8
  for (let i = 0; i < pcm.length; i += block) {
    const out = encoder.encodeBuffer(pcm.subarray(i, i + block))
    if (out.length) chunks.push(new Uint8Array(out))
  }
  const tail = encoder.flush()
  if (tail.length) chunks.push(new Uint8Array(tail))
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const result = new Uint8Array(new ArrayBuffer(total))
  let at = 0
  for (const c of chunks) {
    result.set(c, at)
    at += c.length
  }
  return result
}

/** Averages all channels into one. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const length = channels[0].length
  const mono = new Float32Array(length)
  for (const channel of channels) for (let i = 0; i < length; i++) mono[i] += channel[i] / channels.length
  return mono
}

/** Decodes with the browser's own decoder, then encodes to MP3. Returns null if the audio cannot be decoded. */
export async function audioBlobToMp3(blob: Blob): Promise<Blob | null> {
  const Ctx: typeof AudioContext | undefined =
    typeof AudioContext !== 'undefined' ? AudioContext : (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  const context = new Ctx()
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    if (decoded.length === 0) return null
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
    const bytes = await encodeMp3(toMono(channels), decoded.sampleRate)
    return bytes.length > 0 ? new Blob([bytes], { type: 'audio/mpeg' }) : null
  } catch {
    return null
  } finally {
    void context.close().catch(() => undefined)
  }
}
