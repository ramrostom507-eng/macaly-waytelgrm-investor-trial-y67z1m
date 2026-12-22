/** Normalize a phone number to E.164-like "+<digits>". Returns null if invalid. */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim()
  // Accept "00" international prefix as "+".
  const withPlus = trimmed.startsWith("00") ? "+" + trimmed.slice(2) : trimmed
  const digits = withPlus.replace(/[^\d]/g, "")
  if (!withPlus.startsWith("+")) return null
  if (digits.length < 7 || digits.length > 15 || digits.startsWith("0")) {
    return null
  }
  return "+" + digits
}
