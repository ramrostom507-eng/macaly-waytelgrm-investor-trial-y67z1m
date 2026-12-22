/**
 * Insert `insert` (usually one emoji) into `text`, replacing the selected range
 * [start, end). `max` is a UTF-16 length cap (the textarea's maxLength).
 *
 * If the emoji would not fit, nothing changes: we never cut the existing text
 * and never insert half of an emoji (surrogate pair / ZWJ sequence).
 */
export function insertAtSelection(
  text: string,
  start: number,
  end: number,
  insert: string,
  max: number,
): { text: string; caret: number } {
  const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)
  const from = clamp(Math.min(start, end), 0, text.length)
  const to = clamp(Math.max(start, end), from, text.length)
  const remaining = text.length - (to - from)
  if (remaining + insert.length > max) return { text, caret: from }
  return {
    text: text.slice(0, from) + insert + text.slice(to),
    caret: from + insert.length,
  }
}
