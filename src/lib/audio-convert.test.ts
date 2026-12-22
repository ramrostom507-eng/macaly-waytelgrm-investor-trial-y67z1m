import { describe, it, expect } from 'vitest'
import { encodeMp3, toMono } from './audio-convert'

function sine(seconds: number, rate: number, hz = 440): Float32Array {
  const out = new Float32Array(Math.floor(seconds * rate))
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / rate)
  return out
}

describe('encodeMp3', () => {
  it('produces a real MP3 stream (frame sync) of the expected size at 64 kbps', async () => {
    const bytes = await encodeMp3(sine(2, 24000), 24000)
    expect(bytes[0]).toBe(0xff)
    expect(bytes[1] & 0xe0).toBe(0xe0)
    // 2 s at 64 kbps is about 16 KB
    expect(bytes.length).toBeGreaterThan(12000)
    expect(bytes.length).toBeLessThan(20000)
  })

  it('handles 48 kHz recordings and clipping without throwing', async () => {
    const loud = sine(1, 48000).map((v) => v * 4)
    expect((await encodeMp3(loud, 48000)).length).toBeGreaterThan(4000)
  })
})

describe('toMono', () => {
  it('averages channels and keeps mono untouched', () => {
    const left = new Float32Array([1, 0.5])
    const right = new Float32Array([-1, 0.5])
    expect(Array.from(toMono([left, right]))).toEqual([0, 0.5])
    expect(toMono([left])).toBe(left)
  })
})
