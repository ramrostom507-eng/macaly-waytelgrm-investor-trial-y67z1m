import { describe, it, expect, vi } from 'vitest'
import { resolveMime, nameForMime, shareMediaUrl } from './share-media'

function fakeResponse(type: string, bytes = 64): Response {
  return { ok: true, blob: async () => new Blob([new Uint8Array(bytes)], { type }) } as unknown as Response
}
const wavResponse = () => fakeResponse('audio/wav')

function nav(over: Partial<Record<'share' | 'canShare' | 'writeText', unknown>> = {}) {
  const share = (over.share as ReturnType<typeof vi.fn>) ?? vi.fn().mockResolvedValue(undefined)
  const canShare = (over.canShare as ReturnType<typeof vi.fn>) ?? vi.fn().mockReturnValue(true)
  const writeText = (over.writeText as ReturnType<typeof vi.fn>) ?? vi.fn().mockResolvedValue(undefined)
  return { share, canShare, writeText, navigator: { share, canShare, clipboard: { writeText } } as unknown as Navigator }
}

const base = { url: 'https://assets.example/voice.wav', fileName: 'WAYTELGRM-translation.wav', title: 'T', text: 'Translated voice' }

describe('resolveMime / nameForMime', () => {
  it('replaces the generic stored type with the real one from the extension', () => {
    expect(resolveMime('voice-1797177027837.webm', 'application/octet-stream')).toBe('audio/webm')
    expect(resolveMime('clip.m4a', '')).toBe('audio/mp4')
  })
  it('keeps a specific declared type and strips codec parameters', () => {
    expect(resolveMime('a.bin', 'audio/ogg; codecs=opus')).toBe('audio/ogg')
  })
  it('makes the file extension agree with the MIME type', () => {
    expect(nameForMime('translation.webm', 'audio/wav')).toBe('translation.wav')
    expect(nameForMime('photo', 'image/jpeg')).toBe('photo.jpg')
  })
})

describe('shareMediaUrl', () => {
  it('shares the real audio file through the share sheet (the working path)', async () => {
    const n = nav()
    const fetchImpl = vi.fn().mockResolvedValue(wavResponse())
    const result = await shareMediaUrl({ ...base, nav: n.navigator, fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(result).toBe('shared-file')
    const data = n.share.mock.calls[0][0] as { files: File[] }
    expect(data.files[0].type).toBe('audio/wav')
    expect(data.files[0].name).toBe('WAYTELGRM-translation.wav')
    expect(fetchImpl).toHaveBeenCalledWith(base.url, expect.anything())
  })

  it('shares a voice note stored as application/octet-stream by correcting its type', async () => {
    const n = nav({ canShare: vi.fn((d: { files: File[] }) => d.files[0].type === 'audio/webm') })
    const fetchImpl = vi.fn().mockResolvedValue(fakeResponse('application/octet-stream', 8))
    const result = await shareMediaUrl({
      url: 'https://x/y', fileName: 'voice-1.webm', mimeType: 'application/octet-stream', title: 'T',
      nav: n.navigator, fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result).toBe('shared-file')
  })

  it('falls back to sharing the link when files are not shareable', async () => {
    const n = nav({ canShare: vi.fn().mockReturnValue(false) })
    const result = await shareMediaUrl({ ...base, linkFallback: true, nav: n.navigator, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('shared-link')
    expect(n.share).toHaveBeenCalledWith({ title: 'T', text: 'Translated voice', url: base.url })
  })

  it('falls back to the link when the file cannot be fetched', async () => {
    const n = nav()
    const result = await shareMediaUrl({ ...base, linkFallback: true, nav: n.navigator, fetchImpl: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch })
    expect(result).toBe('shared-link')
  })

  it('falls back to the link when sharing the file throws a permission error', async () => {
    const share = vi.fn().mockRejectedValueOnce(Object.assign(new Error('expired'), { name: 'NotAllowedError' })).mockResolvedValueOnce(undefined)
    const n = nav({ share })
    const result = await shareMediaUrl({ ...base, linkFallback: true, nav: n.navigator, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('shared-link')
    expect(share).toHaveBeenCalledTimes(2)
  })

  it('does not retry or show an error when the user closes the share sheet', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('cancel'), { name: 'AbortError' }))
    const n = nav({ share })
    const result = await shareMediaUrl({ ...base, linkFallback: true, nav: n.navigator, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('cancelled')
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('copies the link when the device has no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const navigatorLike = { clipboard: { writeText } } as unknown as Navigator
    const result = await shareMediaUrl({ ...base, linkFallback: true, nav: navigatorLike })
    expect(result).toBe('copied')
    expect(writeText).toHaveBeenCalledWith(`Translated voice\n${base.url}`)
  })

  it('never shares a private link: without linkFallback a failed file share reports failure', async () => {
    const n = nav({ canShare: vi.fn().mockReturnValue(false) })
    const result = await shareMediaUrl({ ...base, nav: n.navigator, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('failed')
    expect(n.share).not.toHaveBeenCalled()
  })

  it('reports unsupported when nothing can be done', async () => {
    const navigatorLike = {} as unknown as Navigator
    expect(await shareMediaUrl({ ...base, nav: navigatorLike })).toBe('unsupported')
  })

  it('converts audio to MP3 before sharing so WhatsApp accepts it', async () => {
    const n = nav()
    const convertAudio = vi.fn().mockResolvedValue(new Blob([new Uint8Array([0xff, 0xfb, 0x90, 0x00])], { type: 'audio/mpeg' }))
    const result = await shareMediaUrl({ ...base, nav: n.navigator, convertAudio, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('shared-file')
    const file = (n.share.mock.calls[0][0] as { files: File[] }).files[0]
    expect(file.type).toBe('audio/mpeg')
    expect(file.name).toBe('WAYTELGRM-translation.mp3')
    expect(convertAudio).toHaveBeenCalledTimes(1)
  })

  it('shares the original audio when conversion fails', async () => {
    const n = nav()
    const convertAudio = vi.fn().mockRejectedValue(new Error('decode failed'))
    const result = await shareMediaUrl({ ...base, nav: n.navigator, convertAudio, fetchImpl: vi.fn().mockResolvedValue(wavResponse()) as unknown as typeof fetch })
    expect(result).toBe('shared-file')
    expect((n.share.mock.calls[0][0] as { files: File[] }).files[0].type).toBe('audio/wav')
  })

  it('does not convert images or documents, nor audio that is already MP3', async () => {
    const convertAudio = vi.fn()
    const n = nav()
    await shareMediaUrl({ url: 'https://x/p.png', fileName: 'p.png', title: 'T', nav: n.navigator, convertAudio, fetchImpl: vi.fn().mockResolvedValue(fakeResponse('image/png')) as unknown as typeof fetch })
    await shareMediaUrl({ url: 'https://x/a.mp3', fileName: 'a.mp3', title: 'T', nav: nav().navigator, convertAudio, fetchImpl: vi.fn().mockResolvedValue(fakeResponse('audio/mpeg')) as unknown as typeof fetch })
    expect(convertAudio).not.toHaveBeenCalled()
  })
})
