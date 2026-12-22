/** Mirrors convex/phone.ts: "+<digits>" or null when invalid. */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim()
  const withPlus = trimmed.startsWith('00') ? '+' + trimmed.slice(2) : trimmed
  const digits = withPlus.replace(/[^\d]/g, '')
  if (!withPlus.startsWith('+')) return null
  if (digits.length < 7 || digits.length > 15 || digits.startsWith('0')) {
    return null
  }
  return '+' + digits
}

/** Deterministic avatar hue from a string, used with hsl() inline. */
export function hueFrom(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360
  return h
}

export function initialsOf(text: string): string {
  const clean = text.trim()
  if (!clean) return '?'
  const parts = clean.split(/\s+/).slice(0, 2)
  return parts.map((p) => Array.from(p)[0]).join('').toUpperCase()
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
